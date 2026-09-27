# Google Flow private API (reverse engineered 2026-09-26, build boq_labs-ai-sandbox-frontend_20260925.00_p0)

Origin: https://flow.google.com  (labs.google/fx/tools/flow redirects here)

## Transport

### batchexecute (unary)
POST /_/AiSandboxAngularFrontend/data/batchexecute?rpcids=<ID>&source-path=<path>&bl=<WIZ.cfb2h>&f.sid=<WIZ.FdrFJe>&hl=en&_reqid=<n>&rt=c
Headers: content-type: application/x-www-form-urlencoded;charset=UTF-8, x-same-domain: 1, cookies (credentials: include)
Body: f.req=JSON([[[ID, JSON(payload), null, "generic"]]]) & at=<WIZ.SNlM0e> &
Response: `)]}'` then length-prefixed chunks; find ["wrb.fr", ID, JSON(data), null,null,null,"generic"]; error shows as e[5] e.g. [3] = INVALID_ARGUMENT.

### Streaming (agent)
POST /_/AiSandboxAngularFrontend/data/google.internal.labs.aisandbox.proto.flow.agent.v1.FlowCreationAgentService/StreamChat?bl=..&f.sid=..&hl=en&_reqid=..&rt=c
Body: f.req=JSON([null, JSON(payload)]) & at=... &
Response: sequence of ["wrb.fr", null, JSON(chunk)] chunks.

Payloads are protobuf-as-JSON-arrays: field N -> index N-1.
Bundle declares: new _.py("ID", ResponseClass, RequestClass, [_.Hm, isReadOnly, _.Gm, "/Service.Method"])

## reCAPTCHA Enterprise (IMPORTANT)
Generation requests embed a token in the client context: [..., [token, 1]] at context index 10.
Page mints via grecaptcha.enterprise.execute(siteKey, {action}).
siteKey = the `render=` param of the enterprise.js <script> (seen: <the render= key of the enterprise.js script on the page>).
Actions: IMAGE_GENERATION, VIDEO_GENERATION, AUDIO_GENERATION, CHAT_GENERATION, TEXT_GENERATION, APP_GENERATION, UPLOAD_IMAGE.
=> Generation can only be issued from inside a real, signed-in Flow page. CRUD calls need only cookies + `at`.

Client context `$x`: [null, 22, null, null, null, projectId, null, null, null, null, [recaptchaToken, 1]]

## Projects
- CreateProject jHPbke: ["projects/*", [null, [title]], [null, 22]] -> [projectId, [title]]
- GetProjects UpteDb: ["projects/*", 21, null,null,null,null,[1]] -> [[[id,[title,null,[s,ns],thumbUrl]], ...]]
- GetProject ngNC2: ["tools/PINHOLE/projects/<id>"]
- GetProjectContents Zzl0ze: ["projects/<id>", null,null,null,[1]] ->
  [0]=? (scenes?), [1]=workflows (generation groups), [2]=media, [3]=voices(30), [5]=entities (characters), [7]=agentInfo

## Characters = EntityService
- CreateEntity C4BZMd: [[projectId, null, null, [1, "Untitled character", []]]] -> entity
- UpdateEntity rzMKMb: [[projectId, entityId, null, entityInfo], [[fieldMaskPath]]]
  entityInfo = [type=1, displayName, characterInfo]
  characterInfo = [ [[primaryMediaWorkflowId]] , [[null, voiceId]] , personalityNotes ]
  masks: entity_info.display_name | entity_info.character_info.personality_notes | entity_info.character_info.audio_references
- Entity (resp): [projectId, entityId, null, entityInfo, primaryMediaId?, [w,h]?, createTime, updateTime]
- Voices: achernar, achird, algenib, algieba, alnilam, aoede, autonoe, callirrhoe, charon, despina, enceladus, erinome, fenrir, gacrux, iapetus, kore, laomedeia, leda, orus, puck, pulcherrima, rasalgethi, sadachbia, sadaltager, schedar, sulafat, umbriel, vindemiatrix, zephyr, zubenelgenubi

## Images
- BatchGenerateImages ogiZ0b (recaptcha IMAGE_GENERATION):
  [null, [imgReq], 1, ctx, [workflowUUID, null, [entityId, [slot 0]]]]   <- last part links portrait to character
  imgReq = [null,null,null, seed, aspect(3=16:9), "NARWHAL"(Nano Banana 2), null, ctx, [[[prompt]]], null,null,null, mediaUUID, requestUUID]
  resp: [[[mediaId, null, workflowId, ..., fifeUrl ...]], [[workflowId,null,null,[caption,...],projectId,entityId]]]
- GetMedia as29s: [mediaId]

## Video
- Models (GetModels HTrJv): keys like abra_t2v_4s(_360p), abra_r2v_{4,6,8,10}s(_360p), abra_i2v_*, omni_flash_i2v_*_first_last, veo_3_1_t2v_lite, veo_3_1_*...
  Omni 1.1 Flash = "abra". Credits: r2v 4s 360p = 4, 4s 720p = 7.
- BatchCheckAsyncVideoGenerationStatus jwpduf: [null,null,[[mediaId], ...]] -> [null, creditsLeft, [[mediaId, projectId, workflowId, "CAE", null, [ts, prompt, ..., [null,[[modelKey,aspect,[5],null,1,dur],...,[[entityId]]], ...], null, [statusCode], ...]]]]
  statusCode: 2 queued, 3 running, ... (terminal TBD)
- Direct generation RPCs (to capture): BatchAsyncGenerateVideoReferenceImages MZZa6b, ...Text YhhmEf, ...StartImage eb1hJf, ...StartAndEndImage nprQif, ...ExtendVideo fZytfe

## Agent
- CreateSession csbIsb: [projectId, null, clientUUID] 
- ListSessions mrlkwd: [projectId]
- StreamChat payload (new message):
  [sessionId, [ [[[text]]], null, null, [[entityId], ...] ], ["projects/<id>", null, [token,1], null, null, 1]]
- StreamChat (approve permission): [sessionId, [[[["Approve"]]]], ["projects/<id>", null, [token,1], null, null, 2], null, 1]
- Stream chunks: [[null, [[msgId,null,[thinkingText]]], turnId], ...] | tool calls [id,null,null,[name,name,[[[arg,[null,num|null,str|...]]]]]]
  e.g. ask_for_permission {num_total,total_cost,num_images,num_videos}, generate_video_with_references {...}, text chunks containing A2UI json.
- Agent settings/instructions: UpdateAgentInfo Kcr7Ub: ["projects/<id>", agentInfo, [[mask]]]
  mask "project_brief": agentInfo=[null, [enabled=1, [[uuid, title, text, active=1], ...]]]
  mask "default_generation_settings.image_defaults": agentInfo=[null,null,[[null, aspect, count, model]]]
  (video defaults at same list: [null,2,1,null,"veo_3_1_lite"]; confirm-before-generate at agentInfo[4])

## Model instructions (preambles)
- ListPreambles OqcWz: [] -> []
- CreatePreamble Yw72Rc / UpdatePreamble JnpaK / DeletePreamble x9P9ne (shape TBD)

## Scenes
- CreateScene rqZuUc: ["projects/<id>", null,null,null, 2] -> [[sceneId, title, null, created, updated, 2, null, []]]

## Findings after live testing (2026-09-27)

- **Direct generation is refused.** A MZZa6b request identical to the UI's (same payload, fresh page-minted
  reCAPTCHA token) returned `[7, …, "PUBLIC_ERROR_UNUSUAL_ACTIVITY"]` with no credits charged. The same request
  issued by pressing Generate in Flow's composer succeeded. Generation therefore goes through the UI.
- Non-generating RPCs (projects, EntityService, scenes, UpdateAgentInfo, status, media) need no reCAPTCHA and work directly.
- GetModels: families are nested inside data[0] (element 4); per-model price m[4] = [[tier,[[null,credits]]],…];
  duration m[16]; resolution m[23][0][0] (4=360p, 1=720p). 99 models across Omni 1.1 Flash, Veo 3.1 Lite/Fast/Quality,
  low-priority and upsamplers. Keys ending `_fl` are first+last-frame models.
- Video defaults (UpdateAgentInfo mask default_generation_settings.video_defaults): [model, aspect, count].
- Credit approval (mask credit_spend_approval_policy): agentInfo field 4 = 1 always ask, 2 auto-approve.
- Status codes: 6 (queued, manual), 2 (queued, agent) -> 3 (done). Failures carry PUBLIC_ERROR_* strings.
- Media records: generation details at index 6 for images, 7 for videos; prompt at [..][0][7].
- Composer UI: the ingredient picker preselects the most recent asset; "Add to prompt" adds the highlighted
  item only (class `asset-item-active`), so select explicitly and verify the chip type
  (`flow-{character,video,image}-ingredient-chip`). The settings menu has no backdrop; toggle it with its button.
