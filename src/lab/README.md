# Face Lab

## Formula reference

Use case-sensitive input names such as `jawOpen`, `mouthClose`, `FaceAngleX`, `MouthSmile` and `VoiceVolume`. Enabled outputs run in list order. A formula can use the final value of any earlier enabled output. An output named after an input replaces that input for subsequent formulas and the renderer.

- Names match `[A-Za-z_][A-Za-z0-9_]*`. Output names must be unique. Use letters and digits only for VTube Studio custom parameters.
- Numbers include `.5` and `1e-3`. Constants are `pi` and `e`.
- Operators include `+ - * / % ^` (power), `< <= > >= == !=`, `! && ||`, parentheses and `condition ? yes : no`. Zero is false. Comparisons and logical operators return 0 or 1. Logical operators and ternaries short-circuit.
- Functions include `min(a,b,...)`, `max(a,b,...)`, `clamp(x,lo,hi)`, `lerp(a,b,t)`, `smoothstep(lo,hi,x)`, `pow(x,y)`, `atan2(y,x)`, and unary `abs sqrt sin cos tan asin acos atan floor ceil round sign exp log`. Angles in trig functions are radians.
- Examples include `clamp((jawOpen - mouthClose) * 1.5, 0, 1)`, `smoothstep(0.02, 0.6, VoiceVolume)` and `EyeOpenLeft < 0.2 ? 0 : EyeLeftX`.
- Unknown names, malformed formulas and non-finite results show an error by output name and use that output's default. No property access, assignment or scripts are allowed.

Curves use piecewise linear interpolation on normalized coordinates from 0 to 1. Inversion flips the mapped height. Gain and offset apply in the input's units. Delay is 0–2000 ms. Smoothing runs from 0 (off) to 1 (strongest). The raw monitor shows inputs before curves. The output monitor shows clamped, delayed and smoothed results.

Use `useLab()` in React, `getProfile()` for the current active profile outside React and `processLab(inputs, performance.now())` once per render frame. Network relays start disabled. Desktop checks for local USB devices automatically when AyatLink is selected in Auto or USB only mode.

## Working with profiles

- **Standard** passes the usual face channels through. **ARKit** exposes each of the 52 blendshapes as an editable output. **Advanced mouth** combines lip, jaw and tongue movement with voice volume. **VBridger style** also adds expressions for the brows, eyes, cheeks and nose. These are original Face Lab profiles inspired by the [VBridger manual](https://cdn.cloudflare.steamstatic.com/steam/apps/1898830/manuals/VBridger_Manual_1.06.pdf). Import and export use Face Lab JSON only.
- Select a profile, edit curves and equations, and choose a new name to save a separate copy. Saving with an existing name updates your saved preset. Built-in profiles are read-only. Deleting a preset leaves the current working copy open. The active draft, up to 64 saved presets and source preferences live in this browser's local storage. Export a JSON copy to move between browsers.
- An import accepts one profile of up to 2 MiB, with at most 128 outputs and 256 curves. Each curve needs 2–128 points ordered by increasing x. Output names have a maximum of 64 characters. Avoid `pi`, `e`, `prototype` and Object prototype keys. Each formula can have up to 1,024 characters and 256 tokens. Minimum must be below maximum and the default must fall within that range.
- A working draft can contain incomplete equations. Fix syntax errors before saving or exporting. Input and output names are resolved at runtime. Delay holds the first sample until history is available, then linearly interpolates between timestamped frames. Smoothing uses an exponential filter with a time constant of 500 × smoothing² milliseconds.

## Sources and destinations

1. For a cabled phone, select AyatLink and Auto or USB only. Desktop detects it directly. In a browser, run `npm run usb` and enable Phone link. For Wi-Fi, start the LAN relay, enable Phone link and use the current pairing code. Follow the [transport guide](../../link/README.md). Auto prefers fresh USB samples, and falls back to configured Wi-Fi. Only the network path uses the local WebSocket relay in Desktop.
2. Face forward with a relaxed expression and set neutral. Calibration subtracts position and angle offsets and rescales each expression's remaining travel. The phone sends yaw, pitch and roll in degrees, and position in metres. A 20 cm lateral or vertical movement and a 30 cm depth movement span one unit. A lost face or 500 ms without frames returns control to the local inputs. Microphone and hand signals remain available. When only standard webcam signals are supplied, Face Lab approximates jaw opening, smiles and blinks. Other unavailable blendshapes read as zero.
3. To send to VTube Studio, start its local API, select its port in Face Lab, enable sending and allow the AyatRender Face Lab plugin. Port 8001 is also used by AyatRender's optional inbound bridge. If using both, assign VTube Studio another port. The client sends standard face and voice-volume inputs and enabled outputs. Raw sending adds pre-curve ARKit values. A named output takes priority over the same raw channel.
4. [VTube Studio's plugin API](https://github.com/DenchiSoft/VTubeStudio#adding-new-tracking-parameters-custom-parameters) accepts 4–32 letters or digits for a custom parameter and allows 100 custom parameters per plugin. The client skips unsupported names and reports errors. Authorized tokens are stored locally by port. Profiles never contain tokens or network settings. Removing a Face Lab output stops its injection and leaves the VTube Studio parameter available for existing rigs.
5. VMC requires the link and the VMC switch. The relay sends named blendshape coefficients to **127.0.0.1:39539** only. Enabled outputs are normalized from their declared ranges to 0–1. Remaining slots up to the relay limit of 128 are filled with processed ARKit coefficients. No skeleton or head-pose packets are sent.

## Verification

Run `node --test src/lab/lab.test.mjs` from the repository root. The suite uses a temporary loopback relay for phone pairing and streaming, plus a simulated VTube Studio peer for authorization, registration and injection. It requires no phone or desktop tracking app.
