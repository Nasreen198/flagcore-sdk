let file: NodeJS.Dict<string> | undefined;

/** The file .env in the folder where the application was started. The setup saves its answers there. */
function readFile(): NodeJS.Dict<string> {
  try {
    const { readFileSync } = process.getBuiltinModule("node:fs");
    const { parseEnv } = process.getBuiltinModule("node:util");
    return parseEnv(readFileSync(".env", "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return {}; // Many hosts have no such file, because they set the values themselves.
  }
}

/** One of FlagCore's own settings. A value that is set for the process wins over the file. */
export function setting(name: `FLAGCORE_${string}`): string | undefined {
  try {
    return process.env[name] ?? (file ??= readFile())[name];
  } catch {
    return undefined; // Some hosts don't let a program read its environment.
  }
}

export const isOn = (name: `FLAGCORE_${string}`) => setting(name)?.trim().toLowerCase() === "on";
