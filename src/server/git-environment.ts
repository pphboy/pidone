// Repository bindings inherited from, for example, a parent Git hook must not
// redirect another Task. The delivery transaction supplies its own private
// GIT_DIR, worktree, index and object directory explicitly when needed.
const repositoryBindings = [
  "GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_SHALLOW_FILE",
  "GIT_CEILING_DIRECTORIES", "GIT_PREFIX", "GIT_QUARANTINE_PATH", "GIT_GRAFT_FILE",
];

export function gitEnvironment(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const windows = process.platform === "win32";
  const env: NodeJS.ProcessEnv = {};
  // Windows accepts both Path and PATH in JavaScript objects but Node passes
  // only the first case-insensitive match to CreateProcess.
  const copy = (source: NodeJS.ProcessEnv) => {
    for (const [key, value] of Object.entries(source)) {
      const name = windows ? key.toUpperCase() : key;
      if (value === undefined) delete env[name];
      else env[name] = value;
    }
  };
  copy(process.env);
  for (const key of repositoryBindings) delete env[key];
  // Git can send inherited trace output (including HTTP traffic) to arbitrary
  // files. The guarded checkout supplies a private trace file explicitly.
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_TRACE") || key.startsWith("GCM_TRACE") || key === "GIT_CURL_VERBOSE") delete env[key];
  }
  copy(overrides);
  env.GIT_TRACE_REDACT = "1";

  for (const name of [
    "LOCAL_GIT_DIRECTORY", "GIT_CONFIG", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_PARAMETERS",
    "GIT_SSL_NO_VERIFY", "GIT_SSL_CAPATH", "GIT_SSL_CAINFO", "GIT_ASKPASS", "GITPERLLIB",
    "GIT_CONFIG_COUNT", "GIT_EXEC_PATH",
  ]) delete env[name];
  for (const name of Object.keys(env)) {
    if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(name)) delete env[name];
  }
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_ASKPASS = "";
  env.GCM_INTERACTIVE = "never";
  env.GIT_PAGER = "cat";
  env.GIT_EDITOR = "false";
  env.GIT_SEQUENCE_EDITOR = "false";
  if (windows) env.NODEFAULTCURRENTDIRECTORYINEXEPATH = "1";
  return env;
}
