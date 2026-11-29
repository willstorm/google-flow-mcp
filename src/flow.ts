import { FlowBrowser } from './browser.js';
import * as P from './protocol.js';
import { FlowUi, UiError } from './ui.js';

interface RpcResult { status: number; data?: any; error?: unknown; raw?: string }

export class FlowError extends Error {
  constructor(message: string, readonly details?: unknown) { super(message); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const newUuid = () => crypto.randomUUID().toUpperCase();

function describeError(e: unknown): string {
  const s = JSON.stringify(e);
  const pub = s.match(/PUBLIC_ERROR_[A-Z_]+/)?.[0];
  if (pub === 'PUBLIC_ERROR_UNUSUAL_ACTIVITY') return 'Flow refused the request (PUBLIC_ERROR_UNUSUAL_ACTIVITY: its bot check flagged it). Wait a while and try again, or generate in the Flow UI yourself.';
  if (pub) return `Flow refused the request: ${pub}`;
  return `Flow error ${s}`;
}

export interface ModelRequest { modelKey?: string; family?: string; mode: string; durationSec?: number; resolution?: P.Resolution }

/** "Omni 1.2 Flash" -> [1, 2]; families without a version sort last. */
const familyVersion = (family: string) => (family.match(/\d+(?:\.\d+)*/)?.[0] ?? '0').split('.').map(Number);

const compareVersions = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};

/**
 * Pick a concrete model (duration and resolution are baked into Flow's model keys).
 * Within a family the newest version wins (e.g. Omni 1.2 Flash over 1.1), then the cheapest.
 */
export function chooseModel(all: P.ModelInfo[], opts: ModelRequest): P.ModelInfo {
  if (opts.modelKey) {
    const m = all.find((x) => x.key === opts.modelKey);
    if (!m) throw new FlowError(`Unknown model key "${opts.modelKey}". Use flow_list_models.`);
    return m;
  }
  const models = all.filter((m) => !/low_priority|relaxed|ultra/.test(m.key));
  const fam = (opts.family ?? 'omni').toLowerCase().replace(/\s+/g, ' ');
  const candidates = models.filter((m) =>
    m.mode === opts.mode &&
    (m.family.toLowerCase().includes(fam) || (m.familyKey ?? '').toLowerCase() === fam.replace(/[ .-]+/g, '_')) &&
    (!opts.durationSec || m.durationSec === undefined || m.durationSec === opts.durationSec) &&
    (!opts.resolution || m.resolution === undefined || m.resolution === opts.resolution));
  if (!candidates.length) {
    const avail = models.filter((m) => m.mode === opts.mode).map((m) => `${m.key} (${m.family}, ${m.durationSec ?? '?'}s, ${m.resolution ?? '?'}, ${m.credits ?? '?'} cr)`);
    throw new FlowError(`No ${opts.mode} model for family="${opts.family ?? 'omni'}"${opts.durationSec ? `, ${opts.durationSec}s` : ''}${opts.resolution ? `, ${opts.resolution}` : ''}. Available: ${avail.join('; ')}`);
  }
  return candidates.sort((a, b) => compareVersions(familyVersion(b.family), familyVersion(a.family)) || (a.credits ?? 999) - (b.credits ?? 999))[0];
}

export class FlowClient {
  private modelCache?: { at: number; models: P.ModelInfo[] };
  private uiQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly browser: FlowBrowser) {}

  // -------------------------------------------------------------- transport

  /** Direct RPC for reads and edits that Flow accepts outside its UI (no reCAPTCHA). */
  async rpc(rpcId: string, payload: unknown, sourcePath?: string): Promise<any> {
    const r = await this.browser.evaluate<RpcResult>('rpc', rpcId, payload, sourcePath);
    if (r.error) {
      const code = Array.isArray(r.error) ? r.error[0] : r.error;
      const hint = code === 3 ? ' (INVALID_ARGUMENT: payload rejected; Flow may have changed its API)'
        : code === 7 ? ' (PERMISSION_DENIED)'
        : code === 8 ? ' (RESOURCE_EXHAUSTED: out of credits or rate limited)'
        : code === 'NOT_SIGNED_IN' ? ' (sign in to flow.google.com in the MCP browser)' : '';
      throw new FlowError(`Flow RPC ${rpcId} failed: ${JSON.stringify(r.error)}${hint}`, r.raw);
    }
    return r.data;
  }

  /** Run a UI-driving job; jobs are serialised because they share one Flow tab. */
  private withUi<T>(fn: (ui: FlowUi) => Promise<T>): Promise<T> {
    const run = async () => {
      const page = await this.browser.ready();
      try { return await fn(new FlowUi(page)); }
      catch (e) { if (e instanceof UiError) throw new FlowError(e.message); throw e; }
    };
    const next = this.uiQueue.then(run, run);
    this.uiQueue = next.catch(() => undefined);
    return next;
  }

  async status() {
    return this.browser.evaluate<{ ok: boolean; build?: string; error?: string }>('status');
  }

  // -------------------------------------------------------------- account & models

  async credits(): Promise<number | undefined> {
    const d = await this.rpc(P.RPC.getCredits, []);
    return typeof d?.[0] === 'number' ? d[0] : undefined;
  }

  async models(refresh = false): Promise<P.ModelInfo[]> {
    if (!refresh && this.modelCache && Date.now() - this.modelCache.at < 10 * 60_000) return this.modelCache.models;
    const models = P.parseModels(await this.rpc(P.RPC.getModels, []));
    this.modelCache = { at: Date.now(), models };
    return models;
  }

  /** Pick a concrete model (duration and resolution are baked into Flow's model keys). */
  async resolveVideoModel(opts: ModelRequest): Promise<P.ModelInfo> {
    return chooseModel(await this.models(), opts);
  }

  // -------------------------------------------------------------- projects

  async listProjects() { return P.parseProjects(await this.rpc(P.RPC.listProjects, P.listProjectsPayload(), '/')); }

  async createProject(title: string) {
    const d = await this.rpc(P.RPC.createProject, P.createProjectPayload(title), '/');
    return { id: d?.[0] as string, title: d?.[1]?.[0] as string };
  }

  async contents(projectId: string) {
    return P.parseContents(await this.rpc(P.RPC.getProjectContents, P.projectContentsPayload(projectId), `/project/${projectId}`));
  }

  // -------------------------------------------------------------- characters

  /**
   * With a portrait prompt the character is created through Flow's character
   * builder (which generates the portrait); without one, directly by RPC.
   */
  async createCharacter(o: { projectId: string; name: string; portraitPrompt?: string; voice?: string; personality?: string }) {
    let characterId: string;
    let portrait: P.MediaRef[] | undefined;
    if (o.portraitPrompt) {
      const r = await this.withUi(async (ui) => {
        await ui.openProject(o.projectId, '/character');
        await ui.typePrompt(o.portraitPrompt!);
        const res = await ui.submitGeneration(120_000);
        if (res.error) throw new FlowError(describeError(res.error));
        const id = await this.waitForUrlId(/\/character\/([0-9a-f-]{36})/);
        return { id, images: P.parseGeneratedImages(res.data), entityFromResp: res.data?.[1]?.[0]?.[5] as string | undefined };
      });
      characterId = r.entityFromResp ?? r.id;
      portrait = r.images;
    } else {
      const created = await this.rpc(P.RPC.createEntity, P.createEntityPayload(o.projectId, o.name), `/project/${o.projectId}/character`);
      characterId = P.parseEntity(created?.[0]).id;
    }
    await this.updateCharacter(o.projectId, characterId, 'name', o.name);
    if (o.personality) await this.updateCharacter(o.projectId, characterId, 'personality', o.personality);
    if (o.voice) await this.updateCharacter(o.projectId, characterId, 'voice', o.voice);
    const character = (await this.contents(o.projectId)).characters.find((c) => c.id === characterId);
    return { character, portrait };
  }

  private async waitForUrlId(re: RegExp, timeoutMs = 15_000): Promise<string> {
    const page = await this.browser.ready();
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) { const m = page.url().match(re); if (m) return m[1]; await sleep(300); }
    throw new FlowError('Flow did not open the new item (no id in the URL).');
  }

  async updateCharacter(projectId: string, characterId: string, field: P.CharacterField, value: string) {
    if (field === 'voice' && !(P.VOICES as readonly string[]).includes(value)) throw new FlowError(`Unknown voice "${value}". Use flow_list_voices.`);
    const d = await this.rpc(P.RPC.updateEntity, P.updateEntityPayload(projectId, characterId, field, value), `/project/${projectId}/character/${characterId}`);
    return P.parseEntity(d?.[0]);
  }

  /** Change a character's look with an instruction, in the character editor. */
  async regeneratePortrait(projectId: string, characterId: string, prompt: string) {
    return this.withUi(async (ui) => {
      await ui.openProject(projectId, `/character/${characterId}`);
      await ui.typePrompt(prompt);
      const res = await ui.submitGeneration(120_000);
      if (res.error) throw new FlowError(describeError(res.error));
      return P.parseGeneratedImages(res.data);
    });
  }

  // -------------------------------------------------------------- names for UI selection

  private async ingredientNames(projectId: string, ids: { characterIds?: string[]; imageIds?: string[]; videoIds?: string[] }) {
    const c = await this.contents(projectId);
    const out: { name: string; kind: 'character' | 'image' | 'video' }[] = [];
    for (const id of ids.characterIds ?? []) {
      const ch = c.characters.find((x) => x.id === id || x.name.toLowerCase() === id.toLowerCase());
      if (!ch) throw new FlowError(`Character "${id}" not found in project.`);
      out.push({ name: ch.name, kind: 'character' });
    }
    const caption = (id: string) => c.workflows.find((w: any) => w.mediaId === id || w.workflowId === id)?.caption;
    for (const id of ids.imageIds ?? []) { const n = caption(id); if (!n) throw new FlowError(`Image ${id} not found in project.`); out.push({ name: n, kind: 'image' }); }
    for (const id of ids.videoIds ?? []) { const n = caption(id); if (!n) throw new FlowError(`Video ${id} not found in project.`); out.push({ name: n, kind: 'video' }); }
    return out;
  }

  // -------------------------------------------------------------- images

  async generateImages(o: { projectId: string; prompt: string; aspect: P.ImageAspect; count: number; referenceMediaIds?: string[]; characterIds?: string[] }) {
    const ingredients = await this.ingredientNames(o.projectId, { characterIds: o.characterIds, imageIds: o.referenceMediaIds });
    return this.withUi(async (ui) => {
      await ui.openProject(o.projectId);
      await ui.setMode('manual');
      await ui.clearPrompt();
      await ui.configure({ kind: 'image', aspect: o.aspect, count: o.count });
      for (const i of ingredients) await ui.addIngredient(i.name, i.kind);
      await ui.typePrompt(o.prompt);
      const res = await ui.submitGeneration(120_000);
      if (res.error) throw new FlowError(describeError(res.error));
      return P.parseGeneratedImages(res.data);
    });
  }

  async getMedia(mediaId: string) { return P.parseMedia(await this.rpc(P.RPC.getMedia, [mediaId])); }

  // -------------------------------------------------------------- video

  /**
   * Generate video through Flow's composer. Returns Flow's quote and, unless
   * dryRun, the queued jobs. Refuses when the quote exceeds maxCredits.
   */
  async generateVideo(o: {
    projectId: string; prompt: string; model: P.ModelInfo; aspect: P.VideoAspect; count: number;
    characterIds?: string[]; imageIds?: string[]; videoIds?: string[]; maxCredits: number; dryRun?: boolean;
  }) {
    const ingredients = await this.ingredientNames(o.projectId, { characterIds: o.characterIds, imageIds: o.imageIds, videoIds: o.videoIds });
    return this.withUi(async (ui) => {
      await ui.openProject(o.projectId);
      await ui.setMode('manual');
      await ui.clearPrompt();
      for (const i of ingredients) await ui.addIngredient(i.name, i.kind);
      const isOmni = o.model.familyKey === 'abra' || /omni/i.test(o.model.family);
      const quote = await ui.configure({
        kind: 'video', input: 'ingredients', aspect: o.aspect, model: o.model.family, count: o.count,
        resolution: isOmni ? o.model.resolution : undefined,
        durationSec: isOmni ? o.model.durationSec : undefined,
      });
      if (quote === undefined) throw new FlowError('Could not read Flow\'s credit quote; not generating.');
      if (quote > o.maxCredits) {
        await ui.clearPrompt().catch(() => {});
        throw new FlowError(`Refusing: Flow quotes ${quote} credits, above max_credits=${o.maxCredits}. Raise max_credits to proceed.`);
      }
      await ui.typePrompt(o.prompt);
      if (o.dryRun) { await ui.clearPrompt().catch(() => {}); return { dryRun: true, quotedCredits: quote, ingredients }; }
      const res = await ui.submitGeneration();
      if (res.error) throw new FlowError(describeError(res.error));
      return { quotedCredits: quote, rpc: res.rpcId, ...P.parseVideoJobs(res.data) };
    });
  }

  async videoStatus(mediaIds: string[]) { return P.parseVideoStatus(await this.rpc(P.RPC.videoStatus, P.videoStatusPayload(mediaIds))); }

  async waitForVideos(mediaIds: string[], timeoutSec = 600, pollSec = 8) {
    const deadline = Date.now() + timeoutSec * 1000;
    let last = await this.videoStatus(mediaIds);
    while (last.items.some((i) => i.state !== 'succeeded' && i.state !== 'failed') && Date.now() < deadline) {
      await sleep(pollSec * 1000);
      last = await this.videoStatus(mediaIds);
    }
    const items = await Promise.all(last.items.map(async (i) => i.state === 'succeeded' ? { ...i, videoUrl: (await this.getMedia(i.mediaId)).videoUrl } : i));
    return { items, creditsLeft: last.creditsLeft, timedOut: items.some((i) => i.state !== 'succeeded' && i.state !== 'failed') };
  }

  // -------------------------------------------------------------- scenes

  async createScene(projectId: string) {
    return P.parseCreatedScene(await this.rpc(P.RPC.createScene, P.createScenePayload(projectId), `/project/${projectId}`));
  }

  async addToScene(projectId: string, sceneId: string, workflowIds: string[], index: number) {
    const d = await this.rpc(P.RPC.addWorkflowsToScene, P.addToScenePayload(projectId, sceneId, workflowIds, index), `/project/${projectId}/scene/${sceneId}`);
    return P.parseAddedClips(d);
  }

  /** Scenes hold generations (workflows); map media ids to their workflow ids. */
  async workflowIdsFor(projectId: string, ids: string[]): Promise<string[]> {
    const c = await this.contents(projectId);
    return ids.map((id) => c.workflows.find((w: any) => w.workflowId === id || w.mediaId === id)?.workflowId
      ?? c.media.find((m: any) => m.mediaId === id)?.workflowId ?? id);
  }

  // -------------------------------------------------------------- agent settings (direct RPC; verified)

  async setInstructions(projectId: string, list: P.AgentInstruction[], enabled = true) {
    const d = await this.rpc(P.RPC.updateAgentInfo, P.setInstructionsPayload(projectId, list, enabled), `/project/${projectId}`);
    return P.parseAgentInfo(d?.[0]);
  }

  async setImageDefaults(projectId: string, aspect: P.ImageAspect, count: number, model = 'narwhal_display') {
    return this.rpc(P.RPC.updateAgentInfo, P.imageDefaultsPayload(projectId, aspect, count, model), `/project/${projectId}`);
  }

  async setVideoDefaults(projectId: string, model: string, aspect: P.VideoAspect, count: number) {
    return this.rpc(P.RPC.updateAgentInfo, P.videoDefaultsPayload(projectId, model, aspect, count), `/project/${projectId}`);
  }

  async setApprovalPolicy(projectId: string, policy: keyof typeof P.APPROVAL_POLICY) {
    return this.rpc(P.RPC.updateAgentInfo, P.approvalPolicyPayload(projectId, policy), `/project/${projectId}`);
  }

  async projectDefaults(projectId: string) {
    const d = await this.rpc(P.RPC.getProject, [`tools/PINHOLE/projects/${projectId}`], `/project/${projectId}`);
    const a = d?.[5];
    const img = a?.[2]?.[0]; const vid = a?.[2]?.[1];
    const name = (map: Record<string, number>, n: number) => Object.entries(map).find(([, v]) => v === n)?.[0];
    return {
      imageDefaults: img ? { aspect: name(P.IMAGE_ASPECT, img[1]), count: img[2], model: img[3] } : undefined,
      videoDefaults: vid ? { model: vid[0], aspect: name(P.VIDEO_ASPECT, vid[1]), count: vid[2] } : undefined,
      creditSpendApproval: a?.[3] === 2 ? 'auto_approve' : 'always_ask',
    };
  }

  // -------------------------------------------------------------- agent chat (through the agent panel)

  async listSessions(projectId: string) { return P.parseSessions(await this.rpc(P.RPC.listSessions, [projectId], `/project/${projectId}`)); }

  /**
   * Send one message to Flow's agent via its panel. If it asks to spend
   * credits, approve only when the quoted cost is <= maxCredits.
   */
  async agentChat(o: { projectId: string; message: string; newSession?: boolean; characterIds?: string[]; maxCredits?: number }) {
    const ingredients = await this.ingredientNames(o.projectId, { characterIds: o.characterIds });
    return this.withUi(async (ui) => {
      await ui.openProject(o.projectId);
      if (o.newSession) await ui.startNewAgentSession();
      await ui.setMode('agent');
      await ui.clearPrompt();
      for (const i of ingredients) await ui.addIngredient(i.name, i.kind);
      await ui.typePrompt(o.message);
      const turns = [P.parseAgentChunks(await ui.submitAgentTurn())];
      let approval: 'approved' | 'awaiting' | 'none' = 'none';
      const ask = turns[0].permissionRequest;
      if (ask) {
        if (o.maxCredits !== undefined && (ask.totalCost ?? Infinity) <= o.maxCredits) {
          turns.push(P.parseAgentChunks(await ui.answerPermission('Approve')));
          approval = 'approved';
        } else approval = 'awaiting';
      }
      return this.summarise(o.projectId, turns, approval);
    });
  }

  async agentAnswerPermission(projectId: string, answer: 'Approve' | 'Reject') {
    return this.withUi(async (ui) => {
      await ui.openProject(projectId);
      const turn = P.parseAgentChunks(await ui.answerPermission(answer));
      return this.summarise(projectId, [turn], answer === 'Approve' ? 'approved' : 'none');
    });
  }

  private async summarise(projectId: string, turns: P.AgentTurn[], approval: string) {
    const session = (await this.listSessions(projectId).catch(() => []))[0];
    return {
      session,
      reply: turns.map((t) => t.text).filter(Boolean).join('\n\n'),
      pendingPermission: approval === 'awaiting' ? turns[0].permissionRequest : undefined,
      approval,
      generatedMediaIds: [...new Set(turns.flatMap((t) => t.generatedMediaIds))],
      toolCalls: turns.flatMap((t) => t.toolCalls).filter((c) => c.name !== 'open_chat_panel'),
    };
  }

  // silence unused warning for helpers kept for future direct modes
  static readonly _uuid = newUuid;
}
