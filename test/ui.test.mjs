// Browser tests for the composer settings clicks. Needs a local Chrome (same one the MCP uses).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { FlowUi } from '../dist/ui.js';

const page = `
<style>
  .tile { position: relative; width: 200px; height: 120px; }
  .tile span { position: absolute; top: 4px; left: 4px; }
  .tile img { position: absolute; inset: 0; width: 100%; height: 100%; background: #333; }
  .menu { position: fixed; top: 200px; left: 300px; }
</style>
<div class="tile"><span class="resolution-badge">360p</span><span class="duration">8s</span><img alt="Generated video thumbnail"></div>
<div class="menu"><button id="option" onclick="window.picked = 'menu'">360p</button></div>
`;

test('settings click ignores matching text hidden under another element', async () => {
  const browser = await chromium.launch({ channel: process.env.FLOW_BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(3_000);
    await tab.setContent(page);
    await new FlowUi(tab).clickText('^360p$', 'resolution 360p');
    assert.equal(await tab.evaluate(() => window.picked), 'menu');
  } finally {
    await browser.close();
  }
});

const lengthMenu = `
<div class="menu">
  <span>Length</span><span id="label">4 Sec</span>
  <input type="range" min="3" max="15" step="1" value="4" oninput="document.getElementById('label').textContent = this.value + ' Sec'">
</div>
`;

for (const [want, setting] of [[8, '8 Sec'], [3, '3 Sec'], [15, '15 Sec']]) {
  test(`duration ${want}s moves the Length slider (Omni 1.2 Flash)`, async () => {
    const browser = await chromium.launch({ channel: process.env.FLOW_BROWSER_CHANNEL || 'chrome', headless: true });
    try {
      const tab = await browser.newPage();
      tab.setDefaultTimeout(3_000);
      await tab.setContent(lengthMenu);
      await new FlowUi(tab).setDuration(want, 'Omni 1.2 Flash');
      assert.equal(await tab.textContent('#label'), setting);
    } finally {
      await browser.close();
    }
  });
}

test('duration outside the slider range fails clearly', async () => {
  const browser = await chromium.launch({ channel: process.env.FLOW_BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(3_000);
    await tab.setContent(lengthMenu);
    await assert.rejects(new FlowUi(tab).setDuration(20, 'Omni 1.2 Flash'), /Flow setting not available: 20s duration for Omni 1.2 Flash/);
  } finally {
    await browser.close();
  }
});

test('settings click fails clearly when the only match is covered', async () => {
  const browser = await chromium.launch({ channel: process.env.FLOW_BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(3_000);
    await tab.setContent(page.replace(/<div class="menu">.*<\/div>/, ''));
    await assert.rejects(new FlowUi(tab).clickText('^360p$', 'resolution 360p'), /Flow setting not available: resolution 360p/);
  } finally {
    await browser.close();
  }
});
