# Local plugin bridge

AyatRender implements a subset of the [VTube Studio Public API 1.0](https://github.com/DenchiSoft/VTubeStudio). It runs separately from the renderer. No bridge process is needed for normal studio use.

## Connect a plugin

1. Start the studio as usual. In a second terminal at the project root, run `npm run bridge`. Stop any other application using TCP port 8001 first.
2. Open the studio on `http://127.0.0.1:4187` or `http://localhost:4173`. Both also work with `127.0.0.1`. Enable the plugin API in **one** studio tab. The tab retries every three seconds if the relay is unavailable.
3. Point a desktop plugin at `ws://127.0.0.1:8001/`. The relay accepts plugins only while a studio is connected. There is no LAN listener or UDP discovery.
4. Request a token. Check the name and developer in the browser prompt. These are self-reported. Approve only plugins you expect and trust. Approved plugins can read tracking values and manipulate the current session.
5. Authenticate on each socket. Reuse the token while that studio connection stays active. Disable the API, reload the page, or stop the relay to revoke **all** tokens and disconnect all plugins. Tokens exist only in the tab's memory. Requesting a replacement token requires confirmation and revokes the previous token and sessions for that identity.

For a different local port, start the relay with an exact origin allowlist, for example
`AYAT_STUDIO_ORIGINS=http://localhost:5180,http://127.0.0.1:5180 npm run bridge`.
This replaces the defaults. Use only origins serving a trusted copy of the studio. Wildcards, remote hosts, paths and trailing slashes are rejected.

## Example exchange

Send each request as a separate UTF-8 WebSocket text frame. The optional request ID is 1–64 printable ASCII characters. Replies echo the ID. An error has message type `APIError` and a numeric `data.errorID` plus `data.message`.

```json
{"apiName":"VTubeStudioPublicAPI","apiVersion":"1.0","requestID":"1","messageType":"AuthenticationTokenRequest","data":{"pluginName":"Desk Controller","pluginDeveloper":"Example"}}
```

Copy the returned `data.authenticationToken` into the next request and verify that `data.authenticated` is true.

```json
{"apiName":"VTubeStudioPublicAPI","apiVersion":"1.0","requestID":"2","messageType":"AuthenticationRequest","data":{"pluginName":"Desk Controller","pluginDeveloper":"Example","authenticationToken":"REPLACE_WITH_TOKEN"}}
```

To blend a 15° turn with current tracking at equal weights, send the following frame several times per second. Stop sending to release the input after one second.

```json
{"apiName":"VTubeStudioPublicAPI","apiVersion":"1.0","requestID":"3","messageType":"InjectParameterDataRequest","data":{"mode":"set","parameterValues":[{"id":"FaceAngleX","value":15,"weight":0.5}]}}
```

## Supported requests

Append `Request` to each name below. Successful replies use `Response` instead. The [upstream reference](https://github.com/DenchiSoft/VTubeStudio#contents) describes the JSON fields.

| Names | AyatRender behavior |
| --- | --- |
| APIState, AuthenticationToken, Authentication | Available before authentication. Plugin and developer names must be 3–32 characters. Icons are ignored. |
| Statistics, FaceFound | Reports studio FPS, canvas dimensions, session counts and tracking state. The version field identifies this implementation. |
| InputParameterList, ParameterValue, Live2DParameterList | Read available studio input signals or output model parameters. Names and ranges follow AyatRender. |
| ParameterCreation, ParameterDeletion | Add up to 100 custom channels per plugin (512 total). They appear under Mapping and remain available until deletion or studio disconnection. Only their creator can update or remove them. |
| InjectParameterData | Accepts existing inputs. One socket can set each input with optional weight. Additive values from multiple sockets stack after blending. Each contribution expires independently after one second or on disconnect. A supplied face flag affects API face reporting only. |
| AvailableModels, CurrentModel, ModelLoad | Use IDs returned by the studio library. Load acknowledges selection immediately. Poll CurrentModel for completion. Switching has a two-second cooldown. Mesh and texture counts, largest texture dimension, physics presence and load timing come from the active rig. Unavailable VTS file fields are empty. |
| ArtMeshList | Returns runtime mesh IDs. VTS-specific tags and groups are empty. |
| MoveModel | Absolute or relative movement with a linear transition of 0–2 seconds. Coordinates use center (0, 0), right +X, up +Y and clamp to the canvas edges at ±1. Sizes −100, 0 and 100 correspond to 0.25×, 1× and 4× before studio limits. |
| HotkeysInCurrentModel, HotkeyTrigger | Discover safe actions on the current model and trigger by returned ID. Includes toggling expressions, playing a motion once, stopping motion, clearing expressions, mirroring and resetting pose. Keyboard bindings are private. |
| ExpressionState, ExpressionActivation | Use the returned expression file label. One expression is active at a time. No custom fade or per-expression parameter details. |
| ItemList, ItemLoad, ItemMove, ItemUnload | Use existing prop names and returned instance IDs. Load up to 60 scene items. Move unlocked items instantly and flip or resize them. Unload affects only items created by the same socket. Use unloadWhenPluginDisconnects for temporary items. No custom image data, layer selection, smoothing, animation controls, pinning or load spots. |

Other request types are unsupported, including events, permissions and file access. There is no command for camera, microphone, phone pairing, recording, arbitrary studio actions or opening external resources. The API uses library IDs and display names directly. It does not resolve filenames on disk.

## Trust and limits

The Node process binds only to IPv4 loopback. The private `/studio` path requires an allowed browser origin. The plugin path accepts native clients without an Origin header and browsers from the same allowlist. Web pages on other origins cannot connect. Desktop programs can forge origin headers, so use this only on a trusted machine. Do not proxy, expose or tunnel the listener. Plugin traffic and tokens travel over local unencrypted WebSockets.

The relay limits access to 32 plugin sockets, 256 KiB per plugin frame, 240 frames and 1 MiB per second per socket. Binary or excessive traffic is disconnected. The tab limits confirmation prompts to three per ten seconds and stores up to 64 approvals. Browser confirmation pauses interaction with the tab while open. A lost studio connection invalidates all sessions.

Run `node --test bridge/*.test.mjs` from the project root using a Node version with native TypeScript stripping. The tests use ephemeral loopback ports, real WebSocket clients, a simulated studio and a stub confirmation dialog.
