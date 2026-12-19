import { createHash } from "node:crypto";

export const SOURCE_PAIR_SHA256 =
  "9dca8edf3db1792f4ec2b5ce98b031bc97b44a1219e43617054f605fa023d151";

export const DRAFT_DECISION = Object.freeze({
  execution_enabled: false,
  decision: "deny",
  reason: "DRAFT_POLICY_DISABLED",
  authorization_checked: false,
} as const);

const MAX_INPUT_BYTES = 8192;
const MAX_OPERATION_BYTES = 4096;
const MAX_DEPTH = 32;
const TTL_SECONDS = 900;
const BINDING_FIELDS = [
  "family_id", "actor_user_id", "actor_member_id", "request_id",
  "run_id", "step_id", "agent_id", "runtime_space_id", "runtime_actor_id",
] as const;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Binding = Readonly<Record<(typeof BINDING_FIELDS)[number], string>>;

/** The household writes Bubaly Bot can take. Each one is a whole, frozen
 * operation that the app's own tool executes once the bot accepts it. */
export const RUNTIME_TOOLS = ["groceries.addItems", "tasks.createTodo"] as const;
export type RuntimeTool = (typeof RUNTIME_TOOLS)[number];
export const MAX_GROCERY_ITEMS = 10;
export type RuntimeEnvironment = "synthetic-local" | "synthetic-ci" | "production";
const ENVIRONMENTS: readonly string[] = ["synthetic-local", "synthetic-ci", "production"];
const TODO_PRIORITIES: readonly string[] = ["low", "medium", "high", "urgent"];

export type GroceryItem = Readonly<{
  name: string;
  quantity: string | null;
  category: string | null;
}>;
export type GroceryArgs = Readonly<{ list_id: string; items: readonly GroceryItem[] }>;
export type TodoArgs = Readonly<{
  list_id: string;
  title: string;
  notes: string | null;
  due_date: string | null;
  priority: "low" | "medium" | "high" | "urgent" | null;
  assignee_id: string | null;
}>;

export type Operation = Readonly<{
  contract_version: "0.1.0";
  policy_version: "0.1.0";
  environment: RuntimeEnvironment;
  binding: Binding;
  expires_at: number;
} & (
  | { tool: "groceries.addItems"; args: GroceryArgs }
  | { tool: "tasks.createTodo"; args: TodoArgs }
)>;

type Reason =
  | "JSON" | "DUPLICATE_KEY" | "UNICODE" | "INTEGER" | "DEPTH"
  | "SIZE" | "SCHEMA" | "TEXT" | "CLOCK" | "EXPIRY";

export class ValidationError extends Error {
  readonly code = "INVALID_MESSAGE";
  readonly reason: Reason;
  constructor(reason: Reason) {
    super("Invalid operation: " + reason);
    this.name = "ValidationError";
    this.reason = reason;
  }
}

function check(value: unknown, reason: Reason): asserts value {
  if (!value) throw new ValidationError(reason);
}

function unicode(value: string): void {
  // In Unicode mode a valid surrogate pair is one code point, not a match.
  check(!/[\uD800-\uDFFF]/u.test(value), "UNICODE");
}

/** Restricted canonical JSON from contract section 11; no normalization. */
export function canonicalJson(value: unknown, depth = 0): string {
  check(Number.isSafeInteger(depth) && depth >= 0 && depth <= MAX_DEPTH, "DEPTH");
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "string") {
    unicode(value);
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    check(Number.isSafeInteger(value) && !Object.is(value, -0), "INTEGER");
    return JSON.stringify(value);
  }
  check(typeof value === "object" && value !== null, "JSON");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors);
  check(keys.every(key => typeof key === "string"), "JSON");
  if (Array.isArray(value)) {
    // Reject holes, accessors and extra properties instead of discarding them.
    check(Object.getPrototypeOf(value) === Array.prototype, "JSON");
    check(keys.length === value.length + 1, "JSON");
    const values: string[] = [];
    for (let i = 0; i < value.length; i++) {
      const property = descriptors[String(i)];
      check(property && Object.hasOwn(property, "value") && property.enumerable, "JSON");
      values.push(canonicalJson(property.value, depth + 1));
    }
    return "[" + values.join(",") + "]";
  }
  const prototype = Object.getPrototypeOf(value);
  check(prototype === null || prototype === Object.prototype, "JSON");
  return "{" + (keys as string[]).sort().map(key => {
    const property = descriptors[key];
    check(Object.hasOwn(property, "value") && property.enumerable, "JSON");
    return canonicalJson(key, depth + 1) + ":" +
      canonicalJson(property.value, depth + 1);
  }).join(",") + "}";
}

/** Only JSON text/bytes enter validation, preserving duplicate-key evidence. */
export function parseStrictJson(input: string | Uint8Array): Json {
  let text: string;
  if (typeof input === "string") {
    unicode(input);
    check(Buffer.byteLength(input, "utf8") <= MAX_INPUT_BYTES, "SIZE");
    text = input;
  } else {
    check(input instanceof Uint8Array, "JSON");
    check(input.byteLength <= MAX_INPUT_BYTES, "SIZE");
    try {
      // Preserve a BOM so the parser rejects it, rather than silently removing it.
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(input);
    } catch {
      throw new ValidationError("UNICODE");
    }
  }
  let i = 0;
  const ws = () => {
    while (i < text.length && /[ \t\r\n]/.test(text[i])) i++;
  };
  function read(depth = 0): Json {
    check(depth <= MAX_DEPTH, "DEPTH");
    ws();
    if (text[i] === '"') {
      const pattern = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
      pattern.lastIndex = i;
      const match = pattern.exec(text);
      check(match, "JSON");
      i = pattern.lastIndex;
      const value: string = JSON.parse(match[0]);
      unicode(value);
      return value;
    }
    if (text[i] === "{") {
      i++;
      ws();
      const out: { [key: string]: Json } = Object.create(null);
      const seen = new Set<string>();
      if (text[i] === "}") { i++; return out; }
      while (true) {
        ws();
        check(text[i] === '"', "JSON");
        const key = read(depth + 1);
        check(typeof key === "string", "JSON");
        check(!seen.has(key), "DUPLICATE_KEY");
        seen.add(key);
        ws();
        check(text[i++] === ":", "JSON");
        out[key] = read(depth + 1);
        ws();
        const end = text[i++];
        if (end === "}") return out;
        check(end === ",", "JSON");
      }
    }
    if (text[i] === "[") {
      i++;
      ws();
      const out: Json[] = [];
      if (text[i] === "]") { i++; return out; }
      while (true) {
        out.push(read(depth + 1));
        ws();
        const end = text[i++];
        if (end === "]") return out;
        check(end === ",", "JSON");
      }
    }
    const literals: readonly (readonly [string, Json])[] =
      [["true", true], ["false", false], ["null", null]];
    for (const [word, value] of literals) {
      if (text.startsWith(word, i)) { i += word.length; return value; }
    }
    const pattern = /-?(?:0|[1-9]\d*)/y;
    pattern.lastIndex = i;
    const match = pattern.exec(text);
    check(match, "JSON");
    i = pattern.lastIndex;
    const value = Number(match[0]);
    check(Number.isSafeInteger(value) && !Object.is(value, -0), "INTEGER");
    return value;
  }
  const value = read();
  ws();
  check(i === text.length, "JSON");
  canonicalJson(value);
  return value;
}

function record(value: Json, fields: readonly string[]):
  asserts value is { [key: string]: Json } {
  check(value !== null && typeof value === "object" && !Array.isArray(value), "SCHEMA");
  const keys = Object.keys(value);
  check(keys.length === fields.length && fields.every(key => Object.hasOwn(value, key)), "SCHEMA");
}

function uuid(value: Json): void {
  check(typeof value === "string" && value.length === 36 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value),
  "SCHEMA");
}

function opaqueId(value: Json): void {
  check(typeof value === "string" && value.length >= 1 && value.length <= 128 &&
    !/[^A-Za-z0-9_-]/.test(value), "SCHEMA");
}

function itemText(value: Json, max: number, nullable: boolean): void {
  if (value === null && nullable) return;
  check(typeof value === "string", "SCHEMA");
  const length = [...value].length;
  check(length >= 1 && length <= max, "SCHEMA");
  check(value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value), "TEXT");
}

/** Longer free text (a to-do's notes) may keep line breaks and tabs. */
function noteText(value: Json): void {
  if (value === null) return;
  check(typeof value === "string", "SCHEMA");
  const length = [...value].length;
  check(length >= 1 && length <= 2000, "SCHEMA");
  check(value === value.trim() && !/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value), "TEXT");
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Structural validation only. No policy override, authorization, persistence,
 * clock lookup or execution. Input is bounded by the transport limit; the
 * canonical operation is additionally bounded by the 4096-byte operation limit.
 */
export function validateOperation(input: string | Uint8Array, now: number) {
  check(Number.isSafeInteger(now) && now >= 0 && !Object.is(now, -0), "CLOCK");
  const value = parseStrictJson(input);
  record(value, [
    "contract_version", "policy_version", "environment", "binding",
    "tool", "args", "expires_at",
  ]);
  check(value.contract_version === "0.1.0" && value.policy_version === "0.1.0", "SCHEMA");
  check(typeof value.environment === "string" && ENVIRONMENTS.includes(value.environment), "SCHEMA");
  check(value.tool === "groceries.addItems" || value.tool === "tasks.createTodo", "SCHEMA");
  record(value.binding, BINDING_FIELDS);
  for (const field of BINDING_FIELDS.slice(0, 7)) uuid(value.binding[field]);
  opaqueId(value.binding.runtime_space_id);
  opaqueId(value.binding.runtime_actor_id);
  if (value.tool === "groceries.addItems") {
    record(value.args, ["list_id", "items"]);
    uuid(value.args.list_id);
    const items = value.args.items;
    check(Array.isArray(items) && items.length >= 1 && items.length <= MAX_GROCERY_ITEMS, "SCHEMA");
    const names = new Set<string>();
    for (const item of items) {
      record(item, ["name", "quantity", "category"]);
      itemText(item.name, 300, false);
      itemText(item.quantity, 200, true);
      itemText(item.category, 100, true);
      // Each item must read back as its own row, so one operation never names one twice.
      names.add((item.name as string).toLowerCase());
      Object.freeze(item);
    }
    check(names.size === items.length, "SCHEMA");
    Object.freeze(items);
  } else {
    record(value.args, ["list_id", "title", "notes", "due_date", "priority", "assignee_id"]);
    uuid(value.args.list_id);
    itemText(value.args.title, 300, false);
    noteText(value.args.notes);
    const due = value.args.due_date;
    check(due === null || (typeof due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(due)), "SCHEMA");
    const priority = value.args.priority;
    check(priority === null || (typeof priority === "string" && TODO_PRIORITIES.includes(priority)), "SCHEMA");
    if (value.args.assignee_id !== null) uuid(value.args.assignee_id);
  }
  check(typeof value.expires_at === "number" && Number.isSafeInteger(value.expires_at) &&
    value.expires_at >= 1, "SCHEMA");
  check(value.expires_at > now && value.expires_at - now <= TTL_SECONDS, "EXPIRY");
  const canonical = canonicalJson(value);
  check(Buffer.byteLength(canonical, "utf8") <= MAX_OPERATION_BYTES, "SIZE");

  const idempotency_key = "bb1:" + sha256(canonicalJson({
    contract_version: value.contract_version,
    environment: value.environment,
    binding: value.binding,
  }));
  Object.freeze(value.args);
  Object.freeze(value.binding);
  Object.freeze(value);
  return Object.freeze({
    structurally_valid: true as const,
    operation: value as unknown as Operation,
    operation_hash: sha256(canonical),
    idempotency_key,
    binding_hash: sha256(canonicalJson(value.binding)),
    execution: DRAFT_DECISION,
  });
}
