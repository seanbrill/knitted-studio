// What keeps a small model on track, from what Fred learned (FileFreak CLI 0.44.3) and
// knitted's own trial. Claude needs none of it; a model on this computer gets all of it.
//
//  - An empty reply gets one nudge; a second ends the turn.
//  - The same call again right after it failed is not run; right after it worked with the same
//    answer, the answer says so; a third time in a row ends the turn.
//  - Arguments are taken leniently: "40" for a number is 40, "true" for a flag is true.
//  - Past what it can read, what came before this message is summed up, then older tool answers
//    in this message are left out, keeping the last two.

/** A small model gets this many tool rounds in a turn at most. */
export const MAX_ROUNDS = 40;
export const NUDGE = "You ended your reply with nothing said and no tool called. Answer the person, or call the tool you meant to.";
export const CIRCLES = "A small model can go round in circles: say how to go on, or choose a larger model.";
const LEFT_OUT = "(An older answer, left out so the conversation fits what this model can read.)";

/** A value read the way its schema says it should be: numbers and flags sent as words, objects sent as JSON in a string. */
export function lenient(value, schema) {
  if (!schema || value == null) return value;
  const types = [].concat(schema.type ?? []);
  if (typeof value === "string") {
    const s = value.trim();
    if ((types.includes("number") || types.includes("integer")) && /^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    if (types.includes("boolean") && /^(true|false)$/i.test(s)) return s.toLowerCase() === "true";
    if ((types.includes("object") || types.includes("array")) && /^[[{]/.test(s)) { try { return lenient(JSON.parse(s), schema); } catch { return value; } }
    return value;
  }
  if (Array.isArray(value)) return schema.items ? value.map((x) => lenient(x, schema.items)) : value;
  if (typeof value === "object" && schema.properties) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = lenient(v, schema.properties[k]);
    return out;
  }
  return value;
}

const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : JSON.stringify(v));
const textOf = (answer) => (typeof answer === "string" ? answer : JSON.stringify(answer));

/**
 * The same call made again and again in a row. `check` before a call says whether to run it;
 * `done` after it gives the answer to send, marked when it is the same as the time before.
 */
export function createRepeats() {
  let last = null; // { key, ok, text, streak }
  return {
    check(name, input) {
      const key = `${name} ${stable(input ?? {})}`;
      if (!last || last.key !== key) return { key, run: true, streak: 1 };
      const streak = last.streak + 1;
      if (streak >= 3) return { key, run: false, stop: true, streak };
      if (!last.ok) return { key, run: false, streak, answer: `Not run: you made this same call just before, and it failed: ${last.text.slice(0, 300)} Change what you send, or do something else.` };
      return { key, run: true, streak };
    },
    done(c, ok, answer) {
      const text = textOf(answer);
      const same = last && last.key === c.key && last.ok && ok && last.text === text;
      last = { key: c.key, ok, text: ok ? text : (c.run ? text : last?.text ?? text), streak: c.streak };
      if (!same) return answer;
      const note = "(The same answer as the last time you made this call: nothing has changed since.)";
      return typeof answer === "string" ? `${note}\n${answer}` : [{ type: "text", text: note }, ...answer];
    },
  };
}

/** About how many tokens something is, from its length: JSON reads at about three characters a token. */
export const charsOf = (x) => (typeof x === "string" ? x.length : JSON.stringify(x).length);

const SUM_UP = "You write notes on a conversation so it can go on in less room. Keep exact names and ids (projects, patterns, designs, frames, yarn, knits), what the person asked for, what was done, what was decided, and what is still to do. Write plain notes, at most 400 words. Say nothing else.";

/** A conversation as plain words, for summing up: each tool's answer cut to its start. */
function transcript(messages) {
  const lines = [];
  for (const m of messages) {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content ?? [];
    for (const b of blocks) {
      if (b.type === "text" && b.text.trim()) lines.push(`${m.role === "user" ? "Person" : "Model"}: ${b.text.trim()}`);
      else if (b.type === "tool_use") lines.push(`Model called ${b.name} with ${JSON.stringify(b.input ?? {}).slice(0, 400)}`);
      else if (b.type === "tool_result") {
        const t = typeof b.content === "string" ? b.content : (b.content ?? []).filter((x) => x.type === "text").map((x) => x.text).join(" ");
        lines.push(`${b.is_error ? "It failed" : "It answered"}: ${t.slice(0, 600)}`);
      }
    }
  }
  return lines.join("\n");
}

/** Notes on a conversation, written by the model itself at temperature 0.2, at most 400 words. */
export async function sumUp(provider, messages, { signal, room } = {}) {
  let t = transcript(messages);
  if (room && t.length > room) t = `(The start is left out.)\n${t.slice(-room)}`;
  const r = await provider.ask({ system: SUM_UP, messages: [{ role: "user", content: `The conversation:\n\n${t}\n\nWrite the notes.` }], tools: [], signal, temperature: 0.2, maxTokens: 900 });
  return { text: r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim(), usage: r.usage };
}

/**
 * What to send a model that can read `budget` characters (the instructions and tools counted
 * already): the conversation as it is when it fits; else with what came before this message
 * (from `start`) as notes; else with older tool answers in this message left out too, keeping
 * the last two. `notes()` writes the notes when they are first needed. Says what it did.
 */
export async function fitTo(messages, { start, budget, notes, keep = 2 }) {
  if (charsOf(messages) <= budget) return { messages, did: null };
  let view = messages, did = null;
  if (start > 0) {
    const summary = await notes(messages.slice(0, start));
    const first = messages[start];
    const asked = typeof first.content === "string" ? first.content : (first.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n\n");
    view = [{ role: "user", content: `(Notes on the conversation before this message, summed up to fit:\n${summary})\n\n${asked}` }, ...messages.slice(start + 1)];
    did = "summed";
    if (charsOf(view) <= budget) return { messages: view, did };
  }
  const answers = view.map((m, i) => (m.role === "user" && Array.isArray(m.content) && m.content.some((b) => b.type === "tool_result") ? i : -1)).filter((i) => i >= 0);
  const drop = new Set(answers.slice(0, Math.max(0, answers.length - keep)));
  if (drop.size) {
    view = view.map((m, i) => (drop.has(i) ? { ...m, content: m.content.map((b) => (b.type === "tool_result" ? { ...b, content: LEFT_OUT } : b)) } : m));
    did = did ? "summed and shortened" : "shortened";
  }
  return { messages: view, did };
}
