import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  deriveVault,
  initialCommitment,
  initializeData,
  unhex,
  hex,
  keygen,
} from "../src/sdk.mjs";

const f = JSON.parse(
  readFileSync(new URL("./fixtures/native.json", import.meta.url)),
);
const config = {
  program: unhex(f.program),
  creator: unhex(f.creator),
  salt: unhex(f.salt),
  cluster: unhex(f.cluster),
  delay: 100n,
  operator: unhex(f.operator),
  recovery: unhex(f.recovery),
};

test("SDK derives the address used by the compiled-program fixture", () => {
  const result = deriveVault(config);
  assert.equal(hex(result.address), f.vault);
  assert.equal(hex(result.commitment), f.commitment);
  assert.equal(result.bump, f.bump);
});

test("initial address binds keys, namespace, salt, delay, creator and program", () => {
  for (const field of [
    "operator",
    "recovery",
    "cluster",
    "salt",
    "creator",
    "program",
  ]) {
    const changed = config[field].slice();
    changed[10] ^= 1;
    assert.notEqual(
      hex(deriveVault({ ...config, [field]: changed }).address),
      f.vault,
      field,
    );
  }
  assert.notEqual(
    hex(deriveVault({ ...config, delay: 101n }).address),
    f.vault,
  );
});

test("SDK rejects ambiguous numeric input and preserves exact bigint values", () => {
  for (const delay of [
    Number.MAX_SAFE_INTEGER + 1,
    1.5,
    -1n,
    "1e3",
    "",
    false,
    9n,
  ])
    assert.throws(() => initialCommitment({ ...config, delay }));
  assert.deepEqual(
    initialCommitment({ ...config, delay: "9007199254740993" }),
    initialCommitment({ ...config, delay: 9007199254740993n }),
  );
  const operator = keygen(),
    recovery = keygen();
  try {
    assert.throws(() =>
      initializeData({
        ...config,
        operator,
        recovery,
        expires: Number.MAX_SAFE_INTEGER + 1,
      }),
    );
  } finally {
    operator.secretKey.fill(0);
    recovery.secretKey.fill(0);
  }
});
