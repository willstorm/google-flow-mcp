import type { Page, Response } from 'playwright-core';

/**
 * Drives Flow's own UI for anything that generates media. Flow scores
 * generation requests with reCAPTCHA Enterprise; requests assembled outside
 * its normal UI flow are rejected (PUBLIC_ERROR_UNUSUAL_ACTIVITY). So the MCP
 * does what a person does: attach ingredients, pick settings, type the prompt
 * and press Generate, using real (trusted) mouse and keyboard input. It then
 * reads Flow's own network response to return ids to the caller.
 *
 * Nothing here tries to disguise automation or get around Flow's checks. If
 * Flow refuses a request, the error is returned as-is and not retried.
 */

const GEN_RPCS = /rpcids=(MZZa6b|YhhmEf|eb1hJf|nprQif|jIps6|fZytfe|ogiZ0b)\b/;
const STREAM_CHAT = /FlowCreationAgentService\/StreamChat/;

export class UiError extends Error {}

/** Parse a batchexecute body into the wrb.fr frame for rpcId (or the first one). */
export function parseBatch(text: string, rpcId?: string): { rpcId?: string; data?: any; error?: unknown } {
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('[')) continue;
    try {
      for (const e of JSON.parse(t)) {
        if (Array.isArray(e) && e[0] === 'wrb.fr' && (!rpcId || e[1] === rpcId)) {
          return { rpcId: e[1], data: e[2] ? JSON.parse(e[2]) : undefined, error: e[5] ?? undefined };
        }
      }
    } catch { /* partial line */ }
  }
  return {};
}

export function parseStream(text: string): any[] {
  const out: any[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('[')) continue;
    try { for (const e of JSON.parse(t)) if (Array.isArray(e) && e[0] === 'wrb.fr' && typeof e[2] === 'string') out.push(JSON.parse(e[2])); } catch { /* */ }
  }
  return out;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface ComposerSettings {
  kind: 'image' | 'video';
  input?: 'ingredients' | 'frames';
  aspect?: string; // '9:16', '16:9', '1:1', '4:3', '3:4'
  model?: string; // display name, e.g. 'Omni 1.1 Flash', 'Veo 3.1 - Lite', 'Nano Banana 2'
  resolution?: string; // '360p' | '720p'
  durationSec?: number;
  count?: number;
}

export class FlowUi {
  constructor(private readonly page: Page) {}

  // ------------------------------------------------------------------ navigation

  async openProject(projectId: string, sub = '') {
    const target = `/project/${projectId}${sub}`;
    if (new URL(this.page.url()).pathname !== target) {
      await this.page.goto('https://flow.google.com' + target, { waitUntil: 'domcontentloaded' });
    }
    await this.generateButton().waitFor({ state: 'visible', timeout: 30_000 });
    await this.page.waitForTimeout(800);
  }

  // ------------------------------------------------------------------ composer parts

  /** The visible composer = the visible "Start generation" button's nearest ancestor holding an editor. */
  private generateButton() { return this.page.locator('button[aria-label="Start generation"]:visible').first(); }

  private async tagComposer() {
    const ok = await this.page.evaluate(() => {
      document.querySelectorAll('[data-flowmcp-composer]').forEach((e) => e.removeAttribute('data-flowmcp-composer'));
      let n: HTMLElement | null = [...document.querySelectorAll<HTMLElement>('button[aria-label="Start generation"]')].find((b) => b.offsetParent) ?? null;
      while (n && !n.querySelector('[contenteditable=true]')) n = n.parentElement;
      if (n) n.setAttribute('data-flowmcp-composer', '1');
      return !!n;
    });
    if (!ok) throw new UiError('Flow composer not found on this page.');
    return this.page.locator('[data-flowmcp-composer]');
  }

  async clearPrompt() {
    const c = await this.tagComposer();
    const clear = c.locator('button.clear-button:visible, button[aria-label="Clear prompt"]:visible').first();
    if (await clear.count()) { await clear.click(); await this.page.waitForTimeout(500); }
    const chips = await c.locator('flow-ingredient-chip').count();
    if (chips) throw new UiError(`Could not clear ${chips} existing ingredient(s) from the prompt box.`);
  }

  async chipKinds(): Promise<string[]> {
    const c = await this.tagComposer();
    return c.locator('flow-ingredient-chip').evaluateAll((els) => els.map((el) => {
      const t = [...el.querySelectorAll('*')].map((e) => e.tagName.toLowerCase()).find((n) => /-ingredient-chip$/.test(n)) ?? '';
      return t.replace(/^flow-/, '').replace(/-ingredient-chip$/, '');
    }));
  }

  // ------------------------------------------------------------------ settings menu

  private menuOpen() { return this.page.getByText(/Generating will use \d+ credits?/).first(); }

  private async openSettings() {
    if (await this.menuOpen().isVisible().catch(() => false)) return;
    const c = await this.tagComposer();
    await c.locator('button[aria-label="Settings trigger"]').click();
    await this.menuOpen().waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
  }

  private async closeSettings() {
    if (!(await this.menuOpen().isVisible().catch(() => false))) return;
    const c = await this.tagComposer();
    await c.locator('button[aria-label="Settings trigger"]').click();
    await this.menuOpen().waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
  }

  /**
   * Tag the smallest visible element whose normalised text matches `source` and click it.
   * Matches covered by another element (e.g. the "360p" badge under a video thumbnail in
   * the project grid) are skipped, since a click there would land on the cover instead.
   */
  private async clickText(source: string, what: string, required = true): Promise<boolean> {
    const found = await this.page.evaluate((src) => {
      const re = new RegExp(src);
      const txt = (e: Element) => ((e as HTMLElement).innerText || '').trim().replace(/\s+/g, ' ');
      const vis = (e: Element) => !!((e as HTMLElement).offsetParent && e.getBoundingClientRect().width > 0);
      const onScreen = (e: Element) => {
        const r = e.getBoundingClientRect();
        return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      };
      const reachable = (e: Element) => {
        const r = e.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!hit && e.contains(hit);
      };
      document.querySelectorAll('[data-flowmcp-click]').forEach((e) => e.removeAttribute('data-flowmcp-click'));
      const el = [...document.querySelectorAll('button, [role=radio], [role=tab], [role=option], [role=menuitem], mat-option, li, div, span')]
        .filter((e) => vis(e) && re.test(txt(e)) && (!onScreen(e) || reachable(e)))
        .sort((a, b) => Number(!onScreen(a)) - Number(!onScreen(b))
          || txt(a).length - txt(b).length || a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0];
      if (el) el.setAttribute('data-flowmcp-click', '1');
      return !!el;
    }, source);
    if (!found) { if (required) throw new UiError(`Flow setting not available: ${what}`); return false; }
    await this.page.locator('[data-flowmcp-click]').first().click();
    await this.page.waitForTimeout(400);
    return true;
  }

  /**
   * Older models offer duration buttons ("4s", "6s"); Omni 1.2 Flash has a "Length" slider
   * labelled "8 Sec". The slider is moved with arrow keys, like a person would.
   */
  async setDuration(seconds: number, model?: string) {
    const what = `${seconds}s duration for ${model ?? 'this model'}`;
    if (await this.clickText(`^${seconds}s$`, what, false)) return;
    const slider = this.page.locator('input[type=range]').first();
    if (!(await slider.count())) throw new UiError(`Flow setting not available: ${what} (no duration buttons or Length slider in the menu)`);
    const state = () => this.page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('input[type=range]');
      const label = [...document.querySelectorAll<HTMLElement>('span, div, label')]
        .find((e) => e.offsetParent && /^\d+\s*Sec$/i.test((e.innerText || '').trim()));
      return {
        length: label ? parseInt(label.innerText, 10) : undefined,
        value: input ? Number(input.value) : undefined, min: input?.min, max: input?.max, step: input?.step,
        valueText: input?.getAttribute('aria-valuetext') ?? undefined,
      };
    });
    const now = async () => { const s = await state(); return s.length ?? s.value; };
    const settle = async (previous: number | undefined) => {
      for (let i = 0; i < 10; i++) { await this.page.waitForTimeout(80); const v = await now(); if (v !== previous) return v; }
      return previous;
    };
    // Keyboard first (trusted input, like a person); then set the value directly if keys are ignored.
    await slider.focus();
    for (let i = 0; i < 30; i++) {
      const current = await now();
      if (current === seconds) return;
      if (current === undefined) break;
      await this.page.keyboard.press(current < seconds ? 'ArrowRight' : 'ArrowLeft');
      if ((await settle(current)) === current) break; // keys ignored, or end of the slider
    }
    await slider.fill(String(seconds)).catch(() => {});
    if ((await settle(undefined)) === seconds && (await now()) === seconds) return;
    const s = await state();
    throw new UiError(`Flow setting not available: ${what} (Length slider: label ${s.length ?? '?'} Sec, value ${s.value ?? '?'}, min ${s.min ?? '?'}, max ${s.max ?? '?'}, step ${s.step ?? '?'}${s.valueText ? `, "${s.valueText}"` : ''})`);
  }

  async readQuote(): Promise<number | undefined> {
    const t = await this.menuOpen().textContent().catch(() => null);
    const m = t?.match(/Generating will use (\d+)/);
    return m ? Number(m[1]) : undefined;
  }

  async isManualMode(): Promise<boolean> {
    await this.openSettings();
    const manual = await this.page.evaluate(() => /image\s*Image[\s\S]*videocam\s*Video/.test(
      [...document.querySelectorAll('body *')].map((e) => (e as HTMLElement).innerText || '').find((t) => /Generating will use/.test(t) && t.length < 600) ?? ''));
    await this.closeSettings();
    return manual;
  }

  async setMode(want: 'manual' | 'agent') {
    for (let i = 0; i < 2; i++) {
      if ((await this.isManualMode()) === (want === 'manual')) return;
      const c = await this.tagComposer();
      await c.locator('button', { hasText: /^\s*Agent\s*$/ }).first().click();
      await this.page.waitForTimeout(800);
    }
    throw new UiError(`Could not switch Flow's composer to ${want} mode.`);
  }

  /** Apply settings and return Flow's own credit quote. */
  async configure(s: ComposerSettings): Promise<number | undefined> {
    await this.openSettings();
    await this.clickText(s.kind === 'image' ? '^image Image$' : '^videocam Video$', s.kind);
    if (s.kind === 'video') await this.clickText(s.input === 'frames' ? '^crop_free Frames$' : '^chrome_extension Ingredients$', s.input ?? 'ingredients');
    if (s.aspect) {
      const icon: Record<string, string> = { '16:9': 'crop_16_9', '9:16': 'crop_9_16', '1:1': 'crop_square', '4:3': 'crop_landscape', '3:4': 'crop_portrait' };
      await this.clickText(`^${icon[s.aspect]} ${esc(s.aspect)}$`, `aspect ${s.aspect}`);
    }
    if (s.model) {
      const current = await this.page.getByText(/arrow_drop_down/).filter({ visible: true } as any).first().textContent().catch(() => '');
      if (!current?.includes(s.model)) {
        await this.clickText('^(🍌 )?[A-Za-z].* arrow_drop_down$', 'model menu');
        await this.clickText(`^(volume_up )?(🍌 )?${esc(s.model)}$`, `model "${s.model}"`);
        await this.page.waitForTimeout(600);
      }
    }
    if (s.resolution) await this.clickText(`^${esc(s.resolution)}$`, `resolution ${s.resolution} for ${s.model ?? 'this model'}`);
    if (s.durationSec) await this.setDuration(s.durationSec, s.model);
    if (s.count) await this.clickText(`^x${s.count}$`, `count x${s.count}`);
    await this.page.waitForTimeout(500);
    const quote = await this.readQuote();
    await this.closeSettings();
    return quote;
  }

  // ------------------------------------------------------------------ ingredients

  /**
   * Attach one ingredient from the project's library by display name
   * (character name, or an image/video caption). Adds one at a time because
   * the picker adds only the highlighted item.
   */
  async addIngredient(name: string, kind: 'character' | 'image' | 'video') {
    const c = await this.tagComposer();
    const before = await c.locator('flow-ingredient-chip').count();
    await c.locator('button[aria-label="Add ingredients to the prompt box"]').click();
    const options = this.page.locator('.asset-item-container button[role=option]');
    await options.first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
    const search = this.page.getByPlaceholder('Search assets');
    if (await search.isVisible().catch(() => false)) { await search.fill(name); await this.page.waitForTimeout(1200); }
    const typeWord = kind === 'character' ? 'Character' : kind === 'video' ? 'Video' : 'Image';
    const item = options.filter({ hasText: new RegExp(`^\\s*${esc(name)}\\s*${typeWord}\\b`, 'i') }).first();
    if (!(await item.count())) {
      await this.page.keyboard.press('Escape').catch(() => {});
      throw new UiError(`No ${kind} named "${name}" in this project's library.`);
    }
    await item.click();
    await this.page.waitForTimeout(600);
    // Current Flow attaches on click; older Flow highlights the item and waits for "Add to prompt".
    if ((await this.chipKinds()).length === before) {
      const add = this.page.getByText('Add to prompt', { exact: true });
      await add.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
      if (await add.isVisible().catch(() => false)) { await add.click(); await this.page.waitForTimeout(800); }
    }
    const kinds = await this.chipKinds();
    if (kinds.length !== before + 1 || kinds[kinds.length - 1] !== kind) {
      throw new UiError(`Flow attached the wrong ingredient (expected ${kind} "${name}", prompt now has: ${kinds.join(', ') || 'nothing'}).`);
    }
  }

  // ------------------------------------------------------------------ prompt + submit

  async typePrompt(text: string) {
    const c = await this.tagComposer();
    const ed = c.locator('[contenteditable=true]').first();
    await ed.click();
    await this.page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await this.page.keyboard.press('Backspace');
    await this.page.keyboard.insertText(text);
    await this.page.waitForTimeout(300);
    const got = (await ed.innerText()).trim();
    if (!got.includes(text.slice(0, 20).trim())) throw new UiError('Prompt text did not land in Flow\'s editor.');
  }

  /** Press Generate and return Flow's own generation response. */
  async submitGeneration(timeoutMs = 60_000): Promise<{ rpcId?: string; data?: any; error?: unknown }> {
    const wait = this.page.waitForResponse((r: Response) => GEN_RPCS.test(r.url()) && r.request().method() === 'POST', { timeout: timeoutMs });
    await this.generateButton().click();
    const resp = await wait.catch(() => undefined);
    if (!resp) throw new UiError('Flow did not send a generation request after pressing Generate (a setting may be missing or the button was disabled).');
    return parseBatch(await resp.text());
  }

  /** Send the composer to the agent and return all StreamChat chunks of that turn. */
  async submitAgentTurn(timeoutMs = 180_000): Promise<any[]> {
    const wait = this.page.waitForResponse((r: Response) => STREAM_CHAT.test(r.url()), { timeout: timeoutMs });
    await this.generateButton().click();
    return parseStream(await (await wait).text());
  }

  async answerPermission(answer: 'Approve' | 'Reject', timeoutMs = 180_000): Promise<any[]> {
    const ctl = this.page.getByRole('radio', { name: answer, exact: true }).last();
    await ctl.waitFor({ state: 'visible', timeout: 10_000 });
    const wait = this.page.waitForResponse((r: Response) => STREAM_CHAT.test(r.url()), { timeout: timeoutMs });
    await ctl.click();
    return parseStream(await (await wait).text());
  }

  async startNewAgentSession() {
    const btn = this.page.locator('button:has(mat-icon:text-is("edit_square")):visible').first();
    if (await btn.count()) { await btn.click(); await this.page.waitForTimeout(800); }
  }
}
