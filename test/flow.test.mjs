// Offline tests for picking a model from Flow's catalogue.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseModel } from '../dist/flow.js';

const model = (key, family, mode, durationSec, resolution, credits) => ({ key, family, familyKey: key.split('_')[0], mode, durationSec, resolution, credits });
const catalogue = [
  model('abra_t2v_8s_360p', 'Omni 1.1 Flash', 'text', 8, '360p', 6),
  model('macaron_cookie_t2v_8s_360p', 'Omni 1.2 Flash', 'text', 8, '360p', 8),
  model('macaron_cookie_t2v_15s_360p', 'Omni 1.2 Flash', 'text', 15, '360p', 20),
  model('abra_t2v_8s', 'Omni 1.1 Flash', 'text', 8, '720p', 12),
  model('veo_3_1_lite_t2v', 'Veo 3.1 - Lite', 'text', 8, undefined, 10),
];

test('omni family picks the newest version, not the cheapest', () => {
  assert.equal(chooseModel(catalogue, { family: 'omni', mode: 'text', durationSec: 8, resolution: '360p' }).key, 'macaron_cookie_t2v_8s_360p');
});

test('a specific family version is still honoured', () => {
  assert.equal(chooseModel(catalogue, { family: 'Omni 1.1 Flash', mode: 'text', durationSec: 8, resolution: '360p' }).key, 'abra_t2v_8s_360p');
});

test('durations only the newest version has resolve to it', () => {
  assert.equal(chooseModel(catalogue, { family: 'omni', mode: 'text', durationSec: 15, resolution: '360p' }).key, 'macaron_cookie_t2v_15s_360p');
});

test('no match lists what is available', () => {
  assert.throws(() => chooseModel(catalogue, { family: 'omni', mode: 'text', durationSec: 20 }), /No text model for family="omni", 20s/);
});
