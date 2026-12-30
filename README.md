# FlagCore SDK

Reads feature flags and settings from FlagCore in a JavaScript or TypeScript application. It has no dependencies.

- For **servers** with Node.js 22.12 or newer. Never use it in browser code: everyone could read the key.
- It downloads the settings of one environment and answers from memory. The IDs of your users never leave your application, unless [you allow it](#your-user-ids-in-flagcore), and except for the [test users](#test-a-feature-with-a-few-users) that you entered in FlagCore yourself.

## Install

**Before you start:** sign in at [flagcore-app.vercel.app](https://flagcore-app.vercel.app), create a project, and copy its SDK key for Development. This repository contains only the SDK. FlagCore's website is a separate project.

**1. Install it.** The easiest way is the line on FlagCore's page SDK & Keys. It asks a few questions, installs the SDK and saves your settings.

By hand, in the folder of your server:

```shell
npm install https://github.com/Nasreen198/flagcore-sdk/releases/download/v0.5.0/flagcore-sdk-0.5.0.tgz
```

In a new folder, run `npm init -y` first. pnpm, Yarn and Bun can add the same address.

Then create a file `.env`, and never commit it:

```text
FLAGCORE_SDK_KEY=<paste your key>
FLAGCORE_BASE_URL=https://flagcore-app.vercel.app
FLAGCORE_LIVE_LOG=on
FLAGCORE_USER_IDS=on
```

The last two are optional: the [live log](#test-a-feature-with-a-few-users) of the Evaluation Lab, and [your user IDs](#your-user-ids-in-flagcore) in FlagCore. Leave a line out, and the SDK doesn't do it.

FlagCore shows a key once, when it is created. The key alone decides which environment you get.

**2. Save this as `app.mjs`:**

```js
import { flags } from "flagcore-sdk";

const userId = "user-1"; // Your ID of the signed-in user, or null.

const enabled = await flags.isEnabled("new-dashboard", userId, false);
const banner = await flags.getString("holiday-banner", userId, "Welcome");
const limit = await flags.getNumber("upload-limit", userId, 5);
const theme = await flags.getJson("checkout-theme", userId, { mode: "light" });

console.log({ enabled, banner, limit, theme });

flags.close(); // Only because this program ends here. A server never needs it.
```

**3. Start it:**

```shell
node app.mjs
```

If FlagCore doesn't have these four flags yet, you see the fallbacks and four warnings. Create a flag, switch it on in the environment of your key, and start it again.

**In your own files:** `import` works in `.mjs` files, and in `.js` files if your `package.json` has `"type": "module"`. In older projects, use `const { flags } = require("flagcore-sdk")`.

**On your host,** such as Render or Railway, set the same four settings from your `.env` as environment variables.

**TypeScript:** the types of the SDK are included. Save the example as `app.mts`, run `npm install --save-dev typescript @types/node`, and create a `tsconfig.json`:

```json
{ "compilerOptions": { "module": "nodenext", "types": ["node"], "strict": true, "noEmit": true } }
```

Then `npx tsc` checks your code. Node.js 22.18 or newer starts the file directly: `node app.mts`.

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

In the Evaluation Lab you choose a flag and some users, such as a group of beta testers, and switch the test on. Within 15 seconds, these users have the feature, and nobody else. The live log shows how it goes. If you allowed it during the setup, you add nothing to your code: when your server asks for a tested flag for a test user, the SDK puts a small script into that one answer. Nobody else's answer is changed.

- While a test user has the feature on their page, errors are noticed: in the console, crashes, failed requests, and requests without an answer for 30 seconds. Then a small popup asks what happened. Without an error, it asks once after 20 seconds.
- **What is sent to FlagCore, for test users only:** the user ID that you entered in FlagCore, the path of the page without anything after "?", the first 300 characters of an error, and the answer.
- The page never gets your SDK key. It gets a pass that is good for this user in this test, and that ends with the test.
- **With a Content Security Policy,** allow the address of your FlagCore in `script-src` and `connect-src`. FlagCore never changes such a rule by itself. If your policy has a nonce, the SDK uses it.
- **Which features are on a page?** The ones that your server asked for while it made the answer. So ask for a flag only where you use it. A feature that appears later, without the server, can be marked: `<section data-flag="new-menu">...</section>`.
- This works with every server that uses the HTTP server of Node.js. It is tested with Node.js itself, Express, Fastify and Koa.

**By hand.** Two cases need one line of code:

If your server builds pages in a way that the SDK can't follow, leave `FLAGCORE_LIVE_LOG` out and put this text into the `<head>` yourself. It is empty for everyone who isn't in a running test:

```js
const testScript = await flags.testScript(userId);
const page = `<head>${testScript}</head>`;
```

If your server is an edge function, for example in Deno, add these headers to the answer for your website. They are empty for everyone who isn't in a running test:

```js
const headers = await flags.testHeaders(userId, ["new-menu"]);
```

## Your user IDs in FlagCore

If you allow it, the Evaluation Lab lists the users of your application, and you pick your test users there.

- **Only the ID is sent,** exactly as you pass it to a check. FlagCore gets no name, no page and no answer.
- **Any kind of ID works:** text, such as `user-1`, a UUID or `auth0|5f7c`, whole numbers, and the IDs of MongoDB. Up to 256 characters.
- **Say "no" if your IDs are email addresses** or something else that tells who a person is.
- FlagCore keeps the newest 1,000 users of each environment, and deletes an ID 30 days after the last visit. They all go when you delete the project.
- The SDK collects new users for 10 seconds and sends them together. No check waits for it, and nothing in your application changes when it fails.
- To stop, set `FLAGCORE_USER_IDS=off` or run the setup line again, then restart your application.

## Your own client

`flags` is a client that is ready to use. It reads its settings from the environment of your application, or from the file `.env` in the folder where it was started. For your own settings, create one client for the whole application:

```js
import { createFlagCoreClient } from "flagcore-sdk";

export const flags = createFlagCoreClient({
  sdkKey: process.env.FLAGCORE_SDK_KEY,
  baseUrl: process.env.FLAGCORE_BASE_URL,
  liveLog: true,
  shareUserIds: false,
});
```

Without `liveLog` and `shareUserIds`, your answers from the setup count.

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
| `INVALID_OPTION` | A setting is missing or isn't allowed | The message names it. Is your `.env` in the folder where you start the application? |
| `PAGE_POLICY` | A Content Security Policy keeps the live log out of your pages | Allow the address that the message names |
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
