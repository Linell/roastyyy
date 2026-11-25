// z.toJSONSchema → contracts.schema.json → datamodel-codegen → Pydantic.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { schemas } from "./index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const hands = resolve(here, "../hands");
const schemaPath = resolve(here, "contracts.schema.json");
const outPath = resolve(hands, "toastyyy_hands/contracts.py");

const $defs = Object.fromEntries(
  Object.entries(schemas).map(([name, s]) => {
    const { $schema: _, ...def } = z.toJSONSchema(s, { io: "input" });
    return [name, def];
  }),
);
writeFileSync(
  schemaPath,
  JSON.stringify(
    {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      title: "Contract",
      anyOf: Object.keys($defs).map((name) => ({ $ref: `#/$defs/${name}` })),
      $defs,
    },
    null,
    2,
  ) + "\n",
);

execFileSync(
  "uv",
  [
    "run", "--project", hands, "datamodel-codegen",
    "--input", schemaPath,
    "--input-file-type", "jsonschema",
    "--output", outPath,
    "--output-model-type", "pydantic_v2.BaseModel",
    "--target-python-version", "3.12",
    "--disable-timestamp",
    "--formatters", "builtin",
  ],
  { stdio: "inherit" },
);
console.log(`wrote ${outPath}`);
