# FlagCore SDK

Reads feature flags and settings from FlagCore in a JavaScript or TypeScript application. It has no dependencies.

- For **servers** with Node.js 22.12 or newer. Never use it in browser code: everyone could read the key.
- It downloads the settings of one environment and answers from memory. The IDs of your users never leave your application, except for the [test users](#test-a-feature-with-a-few-users) that you entered in FlagCore yourself.

## Install

You need the address of a FlagCore and an SDK key from its page SDK & Keys. This repository holds only the SDK.

**1. Install it.** The easiest way is the line on the page SDK & Keys of your FlagCore. It installs the SDK and saves your settings.

By hand, in the folder of your server:

```shell
npm install https://github.com/Nasreen198/flagcore-sdk/releases/download/v0.4.0/flagcore-sdk-0.4.0.tgz
```

In a new folder, run `npm init -y` first. pnpm, Yarn and Bun can add the same address.

Then create a file `.env`, and never commit it:

```text
FLAGCORE_SDK_KEY=<paste your key>
FLAGCORE_BASE_URL=<the address of your FlagCore>
```

FlagCore shows a key once, when it is created. The key alone decides which environment you get.

**2. Save this as `app.mjs`:**

```js
import { createFlagCoreClient } from "flagcore-sdk";

// One client for the whole application.
const flags = createFlagCoreClient({
  sdkKey: process.env.FLAGCORE_SDK_KEY,
  baseUrl: process.env.FLAGCORE_BASE_URL,
});

const userId = "user-1"; // Your ID of the signed-in user, or null.

const enabled = await flags.isEnabled("new-dashboard", userId, false);
const banner = await flags.getString("holiday-banner", userId, "Welcome");
const limit = await flags.getNumber("upload-limit", userId, 5);
const theme = await flags.getJson("checkout-theme", userId, { mode: "light" });

console.log({ enabled, banner, limit, theme });

flags.close(); // Only because this program ends here. A server keeps its client.
```

**3. Start it:**

```shell
node --env-file=.env app.mjs
```

If FlagCore doesn't have these four flags yet, you see the fallbacks and four warnings. Create a flag, switch it on in the environment of your key, and start it again.

**In your own files:** `import` works in `.mjs` files, and in `.js` files if your `package.json` has `"type": "module"`. In older projects, use `const { createFlagCoreClient } = require("flagcore-sdk")`.

**TypeScript:** the types of the SDK are included. Save the example as `app.mts`, run `npm install --save-dev typescript @types/node`, and create a `tsconfig.json`:

```json
{ "compilerOptions": { "module": "nodenext", "types": ["node"], "strict": true, "noEmit": true } }
```

Then `npx tsc` checks your code. Node.js 22.18 or newer starts the file directly: `node --env-file=.env app.mts`.

## Ask for a flag

| Method | For | Without a fallback |
|---|---|---|
| `isEnabled(flagKey, userId, fallback)` | Boolean flags | `false` |
| `getString(flagKey, userId, fallback)` | String flags | Always give one |
| `getNumber(flagKey, userId, fallback)` | Number flags | Always give one |
| `getJson(flagKey, userId, fallback)` | JSON flags | Always give one |

- **`userId`** is your own ID of the signed-in user, as text. Pass `null` when nobody is signed in. Overrides and percentages depend on it.
- **`fallback`** is what you get when FlagCore can't answer: no connection yet, an unknown flag, or a flag of another type. When a flag is off, you get the default that is saved in FlagCore.
- `getJson` takes its TypeScript type from the fallback, or from you: `getJson<Theme | null>("checkout-theme", userId, null)`. The saved JSON isn't checked against it. Give the type yourself when the fallback is `[]` or `null`.
- FlagCore's server and the SDK calculate with the same code, so they give the same answer for the same user.

## A new flag in your code

Write the check first. FlagCore finds the flag by itself:

1. Your application asks for a flag that doesn't exist yet. It gets the fallback, so nothing changes for your users.
2. The SDK sends the key and the type of the flag to FlagCore, and the Overview of your project lists it under "Needs attention" within seconds.
3. You click "Add flag" there. The flag starts switched off.

- Only the key and the type are sent, never a user ID or a fallback. The SDK key can't create or change a flag.
- FlagCore can only find a flag when your application really asks for it, so the code has to run once.
- A flag that nobody asks for in 7 days disappears from the list, for example after you corrected a spelling mistake. A project lists at most 100.
- An application without any check has no features that FlagCore could show or switch.

## Test a feature with a few users

In the Evaluation Lab you choose a flag and some users, such as a group of beta testers, and switch the test on. Within 15 seconds, these users have the feature, and nobody else. To see in the live log how it goes, your page needs two things:

**1. One line in its `<head>`:**

```js
const testScript = await flags.testScript(userId);
const page = `<head>${testScript}</head>`;
```

It is an empty text for everyone who isn't in a running test, so it can always stay there.

**2. The key of the flag at each feature:**

```html
<section data-flag="new-menu">...</section>
```

- While a test user has the feature on their page, errors are noticed: in the console, crashes, failed requests, and requests without an answer for 30 seconds. Then a small popup asks what happened. Without an error, it asks once after 20 seconds.
- **What is sent to FlagCore, for test users only:** the user ID that you entered in FlagCore, the path of the page without anything after "?", the first 300 characters of an error, and the answer.
- The page never gets your SDK key. It gets a pass that is good for this user in this test, and that ends with the test.
- With a Content Security Policy, call `testScript(userId, { nonce })` and allow the address of your FlagCore in `script-src` and `connect-src`.
- In React or Next.js, put the feature's element inside `<div data-flag="...">`, and add the text of `testScript` on the server.

## How often it asks, and how long it keeps the settings

The SDK keeps the settings in memory and asks FlagCore for changes regularly. You can choose two times, in milliseconds:

```js
const flags = createFlagCoreClient({
  sdkKey: process.env.FLAGCORE_SDK_KEY,
  baseUrl: process.env.FLAGCORE_BASE_URL,
  refreshIntervalMs: 10_000,
  maxStaleMs: 24 * 60 * 60 * 1000,
});
```

| Setting | What it means | If you leave it out | You can choose |
|---|---|---|---|
| `refreshIntervalMs` | How often the SDK asks for changes | 10 seconds | 5 seconds (`5_000`) to 5 minutes (`300_000`) |
| `maxStaleMs` | How long the saved settings are used without an answer from FlagCore | 24 hours | 15 minutes (`900_000`) to 7 days (`604_800_000`) |

- **A change arrives within the refresh interval plus 5 seconds,** without a restart: normally within 15 seconds. This includes switching a flag off and the kill switch. The 5 seconds are for the request and a small margin.
- A number outside these limits becomes the nearest one. Anything else, such as text, is ignored. Both are reported as `INVALID_OPTION`. Environment variables are text, and can be missing, so write `process.env.REFRESH_MS ? Number(process.env.REFRESH_MS) : undefined`.

## When FlagCore can't be reached

Your application keeps working, and no check ever throws.

| What happens | What your application gets |
|---|---|
| FlagCore is down, too slow, or answers with an error | The last saved settings, for as long as `maxStaleMs` allows. Then the fallbacks |
| Your application starts while FlagCore is down | The fallbacks. Only the first check waits, at most 3 seconds |
| FlagCore is back | The current settings at the next check, without a restart |
| The SDK key was revoked | The saved settings are cleared at the next check, and the fallbacks are used. The SDK tries the key again every 5 minutes |

The settings are only in memory, so they are gone when your application stops. That is why every flag needs a sensible fallback.

An application that can't reach FlagCore can't learn that a feature was killed. Choose a shorter `maxStaleMs` if old settings are worse for you than fallbacks.

## Problem codes

The SDK reports a problem once, not with every check. The code says what to do:

| Code | What it means | What to do |
|---|---|---|
| `FLAG_NOT_FOUND` | This environment has no flag with this key | Add it on the Overview of your project, where it's listed now. If it exists already, compare the key, and check that the SDK key belongs to the right project |
| `TYPE_MISMATCH` | The flag has another type | Use the method that the message names |
| `KEY_REJECTED` | FlagCore refused the SDK key | Copy the whole key again, or rotate it on SDK & Keys. Then restart your application |
| `NETWORK`, `TIMEOUT` | FlagCore can't be reached, or takes longer than 3 seconds | Is FlagCore running? Is `FLAGCORE_BASE_URL` right? The SDK tries again by itself |
| `SERVER`, `INVALID_RESPONSE` | Something answered, but not with settings | Often a wrong `FLAGCORE_BASE_URL`. The SDK tries again by itself |
| `CONFIG_EXPIRED` | FlagCore was away for longer than `maxStaleMs` | The fallbacks are used until it answers |
| `INVALID_OPTION` | A setting is missing or isn't allowed | The message names it. Was your `.env` loaded? |
| `INVALID_ARGUMENT` | The user ID or the flag key isn't text, or the flag key is too long | Correct the call |

## Good to know

- **It never stops your application.** [Problems](#problem-codes) are printed as warnings, or given to you: `createFlagCoreClient({ …, onError: (error) => log(error.code, error.message) })`. They never contain the key.
- **`await flags.ready()`** is optional. It waits for the first settings, at most 3 seconds, and says whether there are any.
- **If your host pauses your application,** as many cloud functions do, a check asks FlagCore first when the last answer is too old. So a change still arrives within the same time. Such a check waits for the answer, normally at most 3 seconds.
- **`flags.close()`** stops asking for changes. Call it when your server shuts down, and at the end of a script. Without it, a script can keep running while FlagCore can't be reached.
- **A new key** is read when your application starts, so restart it after changing the key.

## Work on the SDK

```shell
npm install
npm test
npm run build
```

The folder `src/evaluator` holds the rules that decide what a user gets. FlagCore's server uses the same code.

## Licence

[MIT](LICENSE)
