// Offline tests against real Flow responses captured on 2026-09-27 (signed URLs redacted).
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../dist/protocol.js';
import { parseBatch } from '../dist/ui.js';

const PID = '11111111-2222-4333-8444-555555555555';
const ZARA = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const frame = (rpc, data) => `)]}'\n\n100\n${JSON.stringify([['wrb.fr', rpc, JSON.stringify(data), null, null, null, 'generic']])}\n25\n[["e",4,null,null,1]]\n`;

test('video payload matches the request Flow\'s own UI sent (references, Omni 4s 360p, 9:16, Maya)', () => {
  // Captured from Flow's composer (reCAPTCHA token and random UUIDs normalised).
  const captured = [[[[null, null, [[['Maya walks through a busy spice market and smiles at the camera, handheld vlog shot']]]], null, 'abra_r2v_4s_360p', 1, null, [null, null, null, null, 'U1', 'U2'], null, null, null, [[ZARA]], null, [4]]], [null, 22, null, null, null, PID, null, null, null, null, ['TOKEN', 1]], ['U3', 2]];
  let n = 0;
  const built = P.generateVideoPayload({
    projectId: PID, mode: 'references', prompt: 'Maya walks through a busy spice market and smiles at the camera, handheld vlog shot',
    modelKey: 'abra_r2v_4s_360p', aspect: '9:16', resolution: '360p', count: 1, token: 'TOKEN', characterIds: [ZARA], uuid: () => `U${++n}`,
  });
  assert.deepEqual(built, captured);
});

test('edit payload matches captured EditVideo request', () => {
  const captured = [[[[null, '00000000-0000-4000-8000-000000000003', 0, 96], [null, null, [[['Maya takes a bite of street food tacos at a night market and laughs, handheld vlog shot']]]], 'abra_edit_360p', 1, [null, null, null, null, 'U1', 'U2'], null, null, null, null, null, null, null, [4]]], [null, 22, null, null, null, PID, null, null, null, null, ['TOKEN', 1]], ['U3', 2]];
  let n = 0;
  const built = P.editVideoPayload({ projectId: PID, sourceMediaId: '00000000-0000-4000-8000-000000000003', prompt: 'Maya takes a bite of street food tacos at a night market and laughs, handheld vlog shot', modelKey: 'abra_edit_360p', aspect: '9:16', resolution: '360p', endFrame: 96, token: 'TOKEN', uuid: () => `U${++n}` });
  assert.deepEqual(built, captured);
});

test('parse generation response -> job ids and credits', () => {
  const data = [null, 32, [['00000000-0000-4000-8000-000000000002', null, null, ['Woman walking through spice market', [1790495119, 809000000], null, null, '00000000-0000-4000-8000-000000000001', 'req-1', [1790495122, 780782000]], PID]], [['00000000-0000-4000-8000-000000000001', PID, '00000000-0000-4000-8000-000000000002', 'CAE', null, [[1790495119, 0], 'prompt', null, null, null, null, [null, [['abra_r2v_4s_360p', 3, [5], null, 1, 4]]], null, [6], 1]]]];
  const { rpcId, data: d } = parseBatch(frame('MZZa6b', data));
  assert.equal(rpcId, 'MZZa6b');
  const r = P.parseVideoJobs(d);
  assert.equal(r.creditsLeft, 32);
  assert.deepEqual(r.jobs, [{ mediaId: '00000000-0000-4000-8000-000000000001', workflowId: '00000000-0000-4000-8000-000000000002', caption: 'Woman walking through spice market' }]);
});

test('status: 6 queued, 2 processing, 3 succeeded, errors failed', () => {
  const item = (code, extra) => ['m1', PID, 'w1', 'CAE', null, [[0, 0], 'p', null, null, null, null, [null, [['abra_r2v_4s_360p']]], null, [code], 1], extra];
  assert.equal(P.parseVideoStatus([null, 36, [item(6)]]).items[0].state, 'queued');
  assert.equal(P.parseVideoStatus([null, 36, [item(2)]]).items[0].state, 'processing');
  const done = P.parseVideoStatus([null, 32, [item(3)]]);
  assert.equal(done.items[0].state, 'succeeded');
  assert.equal(done.items[0].modelKey, 'abra_r2v_4s_360p');
  assert.equal(P.parseVideoStatus([null, 36, [item(9, 'PUBLIC_ERROR_UNSAFE_GENERATION')]]).items[0].state, 'failed');
});

test('models: families found inside data[0], highest tier price, modes', () => {
  const m = (key, prices, dur, res) => [key, null, null, null, prices.map((p, i) => [i + 1, [[null, p]]]), null, null, [[[[1]]]], null, null, true, null, [[2, 1]], null, 120, null, dur, true, null, null, null, [], null, [[res]]];
  const data = [[null, null, [[1, []]], [['GEM_PIX', ['Nano Banana']]], [
    ['Omni 1.1 Flash', [m('abra_r2v_4s_360p', [4, 4, 4], 4, 4), m('abra_edit_360p', [10, 10, 10], null, 4)], true, 'abra', [['Omni Flash']]],
    ['Veo 3.1 - Lite', [m('veo_3_1_t2v_lite', [10, 10, 5], 8, 1)], true, 'veo_3_1_lite'],
    ['Veo 3.1 - Quality', [m('veo_3_1_i2v_s_quality_4s_fl', [100, 100, 100], 4, 1)], true, 'veo_3_1_quality'],
  ]]];
  const models = P.parseModels(data);
  assert.equal(models.length, 4);
  assert.deepEqual(models.map((x) => [x.key, x.mode, x.credits, x.durationSec, x.resolution]), [
    ['abra_r2v_4s_360p', 'references', 4, 4, '360p'],
    ['abra_edit_360p', 'edit', 10, undefined, '360p'],
    ['veo_3_1_t2v_lite', 'text', 10, 8, '720p'],
    ['veo_3_1_i2v_s_quality_4s_fl', 'start_end_frames', 100, 4, '720p'],
  ]);
});

test('project contents: characters, scenes, clips, agent instructions', () => {
  const data = [null,
    [['wf-1', null, null, ['Woman waving on beach', [1790448381, 0], null, null, 'vid-1', 'x', [0, 0]], PID], ['wf-2', null, null, ['Travel vlogger smiling in portrait', [1790447859, 0], null, null, 'img-1', 'y', [0, 0]], PID, ZARA]],
    [['vid-1', PID, 'wf-1', 'CAE', null, [[0, 0], 'caption', null, null, null, 'thumb', [null, [['abra_r2v_4s_360p', 3, [5], null, 1, 4]]], null, [3], 1], null, [[null, 572531, null, null, null, null, null, 'Maya waving hello', 'url', null, null, null, 'abra_r2v_4s_360p']]]],
    [['aoede', 3, 'Aoede', ['aoede', null, null, null, null, null, null, null, null, null, [['Aoede', 'Female, breezy, mid pitch', true, 'https://gstatic.com/aitestkitchen/voices/samples/Aoede.wav']]]]],
    [['scene-1', 'Untitled Scene', null, [1790448232, 0], [1790448232, 0], 2, null, []]],
    [[PID, ZARA, null, [1, 'Maya', [[['wf-2']], [[null, 'aoede']], 'Upbeat, curious']], 'img-1', [1376, 768], [1790447856, 0], [1790447926, 0]]],
    [[['wf-3', null, null, ['Woman waving on beach', [0, 0], null, null, 'vid-2', 'c', [0, 0]], PID], 'scene-1', [null, [4], [], [4], [1]]]],
    [null, [true, [['EE77', 'Maya vlog style', 'Always shoot handheld vlog style', true]]], [[null, 3, 1, null, 'narwhal_display'], [null, 2, 1, null, 'veo_3_1_lite']], null, 2],
  ];
  const c = P.parseContents(data);
  assert.equal(c.characters[0].name, 'Maya');
  assert.equal(c.characters[0].voice, 'aoede');
  assert.equal(c.characters[0].personality, 'Upbeat, curious');
  assert.equal(c.characters[0].portraitMediaId, 'img-1');
  assert.equal(c.workflows[1].characterId, ZARA);
  assert.equal(c.media[0].prompt, 'Maya waving hello');
  assert.equal(c.media[0].kind, 'video');
  assert.equal(c.voices[0].description, 'Female, breezy, mid pitch');
  assert.deepEqual(c.sceneClips[0], { sceneId: 'scene-1', workflowId: 'wf-3', caption: 'Woman waving on beach', mediaId: 'vid-2', timing: [null, [4], [], [4], [1]] });
  assert.equal(c.agent.instructions[0].title, 'Maya vlog style');
  assert.equal(c.agent.creditSpendApproval, 'always_ask');
});

test('instruction / defaults / approval payloads match captured writes', () => {
  assert.deepEqual(
    P.setInstructionsPayload(PID, [{ id: 'EE77', title: 'Maya vlog style', text: 'Always shoot handheld', active: true }]),
    [`projects/${PID}`, [null, [1, [['EE77', 'Maya vlog style', 'Always shoot handheld', 1]]]], [['project_brief']]]);
  assert.deepEqual(P.videoDefaultsPayload(PID, 'abra', '9:16', 1), [`projects/${PID}`, [null, null, [null, ['abra', 1, 1]]], [['default_generation_settings.video_defaults']]]);
  assert.deepEqual(P.approvalPolicyPayload(PID, 'auto_approve'), [`projects/${PID}`, [null, null, null, 2], [['credit_spend_approval_policy']]]);
  assert.deepEqual(P.updateEntityPayload(PID, ZARA, 'voice', 'aoede'), [[PID, ZARA, null, [1, null, [null, [[null, 'aoede']]]]], [['entity_info.character_info.audio_references']]]);
});

test('agent stream: permission request, tool call args, text', () => {
  const chunks = [
    [[null, [['call-1', null, null, ['ask_for_permission', 'ask_for_permission', [[['num_total', [null, 1]], ['total_cost', [null, 4]], ['num_images', [null, 0]], ['num_videos', [null, 1]]]]]]], 'call-1'], true],
    [[null, [['call-2', null, null, null, ['generate_video_with_references', 'generate_video_with_references', [[['media_id', [null, null, 'vid-1']], ['status', [null, null, 'queued']]]]]]], 'call-2']],
    [[[[['text', [null, null, '```json\n[{"surfaceUpdate":{"components":[{"id":"t","component":{"Text":{"text":{"literalString":"Your video of Maya is queued."}}}}]}}]\n```']]]], null, 'x'], null, true],
  ];
  const t = P.parseAgentChunks(chunks);
  assert.deepEqual(t.permissionRequest, { totalCost: 4, numVideos: 1, numImages: 0 });
  assert.deepEqual(t.generatedMediaIds, ['vid-1']);
  assert.equal(t.text, 'Your video of Maya is queued.');
});

test('refusal frame surfaces the public error', () => {
  const txt = `)]}'\n\n100\n${JSON.stringify([['wrb.fr', 'MZZa6b', null, null, null, [7, null, [['type.googleapis.com/google.rpc.ErrorInfo', ['PUBLIC_ERROR_UNUSUAL_ACTIVITY']]]], 'generic']])}\n`;
  const r = parseBatch(txt);
  assert.match(JSON.stringify(r.error), /PUBLIC_ERROR_UNUSUAL_ACTIVITY/);
});
