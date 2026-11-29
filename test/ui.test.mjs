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
