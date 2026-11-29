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

test('duration falls back to setting the slider value when arrow keys are ignored', async () => {
  const browser = await chromium.launch({ channel: process.env.FLOW_BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(3_000);
    await tab.setContent(lengthMenu.replace('<input ', '<input onkeydown="event.preventDefault()" '));
    await new FlowUi(tab).setDuration(12, 'Omni 1.2 Flash');
    assert.equal(await tab.textContent('#label'), '12 Sec');
  } finally {
    await browser.close();
  }
});

test('duration outside the slider range fails clearly', async () => {
  const browser = await chromium.launch({ channel: process.env.FLOW_BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(3_000);
    await tab.setContent(lengthMenu);
    await assert.rejects(new FlowUi(tab).setDuration(20, 'Omni 1.2 Flash'), /Flow setting not available: 20s duration for Omni 1.2 Flash \(Length slider: label 15 Sec, value 15, min 3, max 15/);
  } finally {
    await browser.close();
  }
});

// A composer whose asset picker either adds on click (current Flow) or needs "Add to prompt" (older Flow).
const composer = (addsOnClick) => `
<div id="composer">
  <div contenteditable="true"></div><div id="chips"></div>
  <button aria-label="Add ingredients to the prompt box" onclick="document.getElementById('picker').style.display = 'block'">+</button>
  <button aria-label="Start generation">go</button>
</div>
<div id="picker" style="display:none">
  <div class="asset-item-container"><button role="option" onclick="pick(this)">Lívia Character</button></div>
  <button id="add" style="display:none" onclick="attach()">Add to prompt</button>
</div>
<script>
  const attach = () => {
    document.getElementById('chips').innerHTML += '<flow-ingredient-chip><flow-character-ingredient-chip></flow-character-ingredient-chip></flow-ingredient-chip>';
    document.getElementById('picker').style.display = 'none';
  };
  function pick(el) {
    if (${addsOnClick}) { el.remove(); attach(); return; }
    el.classList.add('asset-item-active');
    document.getElementById('add').style.display = 'block';
  }
</script>
`;

for (const addsOnClick of [true, false]) {
  test(`character ingredient attaches when the picker ${addsOnClick ? 'adds on click' : 'needs "Add to prompt"'}`, async () => {
    const browser = await chromium.launch({ channel: process.env.FLOW_BROWSER_CHANNEL || 'chrome', headless: true });
    try {
      const tab = await browser.newPage();
      tab.setDefaultTimeout(3_000);
      await tab.setContent(composer(addsOnClick));
      const ui = new FlowUi(tab);
      await ui.addIngredient('Lívia', 'character');
      assert.deepEqual(await ui.chipKinds(), ['character']);
    } finally {
      await browser.close();
    }
  });
}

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
