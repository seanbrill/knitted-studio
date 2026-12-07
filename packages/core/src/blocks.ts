// knitted's blocks: the parts of a site, built only from layers and the brand's tokens, so each
// one comes out in the project's own type, colours and spacing. Each has ways (its variants),
// and slots for everything a page says: words, pictures, links and lists. A slot is never filled
// with made-up words: one a page leaves empty is drawn as a dashed box with its name on the
// sheet, the checks name it, and a page put to use leaves it out. Blocks are read-only: a sheet
// copies one to make a component of its own (design-pure.ts, copyBlock).

import { makeLayer, nextIdFrom, slotsOf, type ComponentDef, type ComponentPropDef, type Layer, type SlotInfo } from "./layers-pure.ts";

type Short = Record<string, unknown>;
interface BlockSource { key: string; name: string; what: string; ways: { name: string; layers: Short }[]; props?: ComponentPropDef[] }

// ── small makers, so each block reads as what it is ──
const text = (name: string, style: string, o: Short = {}): Short => ({ text: "", style, name, slot: name.toLowerCase(), ...o });
const button = (name: string, variant = "primary", o: Short = {}): Short => ({ button: "", name, variant, slot: name.toLowerCase(), ...o });
const picture = (name = "Picture", ratio = "4:3", o: Short = {}): Short => ({ image: "", alt: "", name, ratio, radius: "md", slot: name.toLowerCase(), ...o });
const row = (name: string, children: Short[], o: Short = {}): Short => ({ stack: "row", name, gap: 4, align: "center", children, ...o });
const column = (name: string, children: Short[], o: Short = {}): Short => ({ stack: "column", name, gap: 4, children, ...o });
const section = (name: string, children: Short[], o: Short = {}): Short => ({ stack: "column", name, tag: "section", width: "page", pad: [9, 0], gap: 7, children, ...o });
/** A list slot: its one layer is drawn once for each item a page gives. */
const list = (name: string, item: Short, o: Short = {}): Short => ({ stack: "column", name, slot: name.toLowerCase(), list: true, gap: 4, children: [item], ...o });
const gridList = (name: string, cols: number, item: Short, o: Short = {}): Short => ({ grid: cols, name, slot: name.toLowerCase(), list: true, gap: 6, children: [item], ...o });
/** Over a section: its eyebrow, title and intro, centred or not. */
const heading = (o: { center?: boolean; eyebrow?: boolean } = {}): Short => column("Heading", [
  ...(o.eyebrow === false ? [] : [text("Eyebrow", "eyebrow")]),
  text("Title", "h2", o.center ? { align: "center" } : {}),
  text("Intro", "lead", o.center ? { align: "center" } : {}),
], { gap: 3, ...(o.center ? { align: "center" } : {}) });
const buttons = (o: Short = {}): Short => row("Buttons", [button("Button"), button("Second button", "secondary")], { gap: 3, ...o });
const logo = (o: Short = {}): Short => ({ image: "yarn:logo", alt: "", name: "Logo", slot: "logo", ratio: "auto", fit: "contain", width: 132, radius: "none", ...o });
const navLinks = (o: Short = {}): Short => ({ stack: "row", name: "Links", slot: "links", list: true, gap: 6, align: "center", children: [
  { stack: "column", name: "Link", slot: "link", children: [text("Label", "label")] },
], ...o });
const menuIcon: Short = { icon: "menu", name: "Menu", hidden: true, at: { mobile: { hidden: false } } };
const onPhoneHidden = { at: { mobile: { hidden: true } } };
const field = (kind: string, label: string, o: Short = {}): Short => ({ field: kind, label, name: label, ...o });

const SOURCES: BlockSource[] = [
  {
    key: "header", name: "Header", what: "the top of every page: the logo, links and a button; a menu button on a phone",
    ways: [
      { name: "Logo left", layers: { stack: "row", name: "Header", tag: "header", width: "page", pad: [5, 0], justify: "between", align: "center", gap: 6, collapse: "never", children: [logo(), navLinks(onPhoneHidden), menuIcon] } },
      { name: "Centred", layers: { stack: "column", name: "Header", tag: "header", width: "page", pad: [5, 0], align: "center", gap: 4, children: [logo(), navLinks(onPhoneHidden), menuIcon] } },
      // On a phone the links and the button are behind the menu button: the header stays one row.
      { name: "With a button", layers: { stack: "row", name: "Header", tag: "header", width: "page", pad: [5, 0], justify: "between", align: "center", gap: 6, collapse: "never", children: [
        logo(), row("Right", [navLinks(), button("Button")], { gap: 6, collapse: "never", ...onPhoneHidden }), menuIcon] } },
    ],
  },
  {
    key: "hero", name: "Hero", what: "the first thing on a page: a headline, a sentence, buttons and a picture",
    ways: [
      { name: "Centred", layers: section("Hero", [
        column("Words", [text("Eyebrow", "eyebrow", { align: "center" }), text("Headline", "display", { align: "center" }), text("Body", "lead", { align: "center", measure: "narrow" }), buttons({ justify: "center" })], { align: "center", gap: 5 }),
        picture("Picture", "16:9", { radius: "lg" }),
      ], { pad: [10, 0], align: "center", gap: 8 }) },
      { name: "Split", layers: section("Hero", [
        row("Columns", [
          column("Words", [text("Eyebrow", "eyebrow"), text("Headline", "display"), text("Body", "lead"), buttons()], { gap: 5, width: "fill" }),
          picture("Picture", "4:3", { radius: "lg", width: "fill" }),
        ], { gap: 8, align: "center" }),
      ], { pad: [10, 0] }) },
      { name: "Picture behind", layers: { stack: "column", name: "Hero", tag: "section", width: "page", pad: [10, 0], minHeight: 640, justify: "center", image: "", slot: "picture", fill: "neutral", children: [
        column("Words", [text("Eyebrow", "eyebrow"), text("Headline", "h1"), text("Body", "lead"), buttons()], { gap: 5, width: 560, fill: "background", radius: "lg", pad: 7 }),
      ] } },
      { name: "With a form", layers: section("Hero", [
        row("Columns", [
          column("Words", [text("Eyebrow", "eyebrow"), text("Headline", "display"), text("Body", "lead")], { gap: 5, width: "fill" }),
          column("Form", [text("Form title", "h4", { level: 2 }), field("text", "Name"), field("email", "Email"), button("Button", "primary", { width: "fill" }), text("Small print", "small")],
            { tag: "form", gap: 4, pad: 7, fill: "background", radius: "lg", shadow: "md", width: 440 }),
        ], { gap: 8, align: "center" }),
      ], { pad: [10, 0] }) },
    ],
  },
  {
    key: "logos", name: "Logos", what: "the names a business works with, or is known by, as their logos",
    ways: [
      { name: "Row", layers: section("Logos", [text("Title", "label", { align: "center" }), { ...list("Logos", picture("Logo", "3:2", { fit: "contain", radius: "none", width: 140 })), stack: "row", gap: 8, justify: "center", align: "center", wrap: true, collapse: "never" }], { pad: [8, 0], gap: 6, align: "center" }) },
      { name: "Grid", layers: section("Logos", [text("Title", "label", { align: "center" }), gridList("Logos", 4, picture("Logo", "3:2", { fit: "contain", radius: "none" }), { gap: 7 })], { pad: [8, 0], gap: 6, align: "center" }) },
    ],
  },
  {
    key: "features", name: "Features", what: "what the business does or offers, a few things side by side",
    ways: [
      { name: "3 across", layers: section("Features", [heading(), gridList("Items", 3, column("Item", [{ icon: "circle-check", name: "Icon", slot: "icon", color: "primary", size: "lg" }, text("Title", "h4", { level: 3 }), text("Body", "body")], { gap: 3 }))]) },
      { name: "4 across", layers: section("Features", [heading({ center: true }), gridList("Items", 4, column("Item", [{ icon: "circle-check", name: "Icon", slot: "icon", color: "primary" }, text("Title", "h4", { level: 3 }), text("Body", "small")], { gap: 3 }), { gap: 5 })]) },
      { name: "With pictures", layers: section("Features", [heading(), gridList("Items", 3, column("Item", [picture("Picture", "3:2"), text("Title", "h4", { level: 3 }), text("Body", "body")], { gap: 3 }))]) },
      { name: "Rows", layers: section("Features", [heading(), list("Items", row("Item", [picture("Picture", "4:3", { width: "fill" }), column("Words", [text("Title", "h3"), text("Body", "body")], { gap: 3, width: "fill" })], { gap: 8 }), { gap: 8 })]) },
    ],
  },
  {
    key: "cards", name: "Cards", what: "things to choose from or read, each with a picture, a title, words and a link",
    ways: [
      { name: "Grid", layers: section("Cards", [heading({ eyebrow: false }), gridList("Items", 3, { stack: "column", name: "Card", radius: "md", border: "neutral", children: [
        picture("Picture", "3:2", { radius: "none" }), column("Words", [text("Title", "h4", { level: 3 }), text("Body", "body"), button("Link", "ghost")], { pad: 5, gap: 3 })] })]) },
      { name: "List", layers: section("Cards", [heading({ eyebrow: false }), list("Items", row("Card", [picture("Picture", "1:1", { width: 200 }), column("Words", [text("Title", "h4", { level: 3 }), text("Body", "body"), button("Link", "ghost")], { gap: 3, width: "fill" })], { gap: 6, align: "start" }), { gap: 6 })]) },
    ],
  },
  {
    key: "stats", name: "Stats", what: "a few numbers that say something true about the business",
    ways: [
      { name: "Row", layers: section("Stats", [text("Title", "h2", { align: "center" }), gridList("Items", 4, column("Stat", [text("Number", "h1", { color: "primary", level: 0 }), text("Label", "body")], { gap: 2, align: "center" }))], { align: "center", fill: "primary/8" }) },
    ],
  },
  {
    key: "steps", name: "Steps", what: "how something works, in order",
    ways: [
      { name: "Numbered", layers: section("Steps", [heading(), gridList("Items", 3, column("Step", [text("Number", "h3", { color: "primary", level: 0 }), text("Title", "h4", { level: 3 }), text("Body", "body")], { gap: 3 }))]) },
      { name: "Timeline", layers: section("Steps", [heading(), list("Items", row("Step", [{ icon: "circle-check", name: "Mark", color: "primary" }, column("Words", [text("Title", "h4", { level: 3 }), text("Body", "body")], { gap: 2, width: "fill" })], { gap: 4, align: "start", collapse: "never" }), { gap: 6 })]) },
    ],
  },
  {
    key: "testimonials", name: "Testimonials", what: "what real customers have said, in their words",
    ways: [
      { name: "Grid", layers: section("Testimonials", [text("Title", "h2"), gridList("Items", 3, { stack: "column", name: "Testimonial", gap: 5, pad: 6, radius: "md", fill: "neutral/8", children: [
        text("Quote", "body", { measure: "none" }), row("Person", [picture("Picture", "1:1", { width: 48, radius: "full" }), column("Who", [text("Name", "label"), text("Role", "small")], { gap: 1 })], { gap: 3, collapse: "never" })] })]) },
      { name: "One big quote", layers: section("Testimonials", [text("Quote", "quote", { align: "center", measure: "wide" }), row("Person", [picture("Picture", "1:1", { width: 56, radius: "full" }), column("Who", [text("Name", "label"), text("Role", "small")], { gap: 1 })], { gap: 3, collapse: "never", justify: "center" })], { align: "center", gap: 6 }) },
    ],
  },
  {
    key: "pricing", name: "Pricing", what: "plans and prices, side by side, each with what it has",
    ways: [
      { name: "Cards", layers: section("Pricing", [heading({ center: true }), gridList("Tiers", 3, { stack: "column", name: "Tier", gap: 5, pad: 7, radius: "lg", border: "neutral", children: [
        text("Name", "h4", { level: 3 }), row("Price", [text("Amount", "h1", { level: 0 }), text("Period", "small")], { gap: 2, align: "end", collapse: "never" }), text("Body", "small"),
        list("Features", row("Feature", [{ icon: "check", name: "Tick", color: "primary", size: "sm" }, text("Words", "body")], { gap: 2, collapse: "never" }), { gap: 2 }),
        button("Button", "primary", { width: "fill" })] }, { min: 280 })], { align: "stretch" }) },
      { name: "List", layers: section("Pricing", [heading(), list("Tiers", row("Tier", [column("Words", [text("Name", "h4", { level: 3 }), text("Body", "small")], { gap: 1, width: "fill" }), text("Amount", "h3", { level: 0 }), button("Button", "secondary")], { gap: 6, pad: [5, 0], collapse: "mobile" }), { gap: 0 })]) },
    ],
  },
  {
    key: "gallery", name: "Gallery", what: "pictures of the work, the place or the people",
    ways: [
      { name: "Grid", layers: section("Gallery", [text("Title", "h2"), gridList("Pictures", 3, picture("Picture", "1:1"), { gap: 4 })]) },
      { name: "Wide", layers: section("Gallery", [text("Title", "h2"), gridList("Pictures", 2, picture("Picture", "16:9"), { gap: 4 })]) },
    ],
  },
  {
    key: "faq", name: "FAQ", what: "questions people ask, with the answers",
    ways: [
      { name: "List", layers: section("FAQ", [text("Title", "h2"), list("Items", column("Item", [text("Question", "h4", { level: 3 }), text("Answer", "body"), { divider: true, name: "Line" }], { gap: 3 }), { gap: 5 })], { gap: 6 }) },
      { name: "Two columns", layers: section("FAQ", [text("Title", "h2"), gridList("Items", 2, column("Item", [text("Question", "h4", { level: 3 }), text("Answer", "body")], { gap: 2 }), { gap: 7 })], { gap: 6 }) },
    ],
  },
  {
    key: "call-to-action", name: "Call to action", what: "the one thing to do next, with a button",
    ways: [
      { name: "Band", layers: section("Call to action", [text("Headline", "h2", { align: "center" }), text("Body", "lead", { align: "center", measure: "narrow" }), button("Button", "secondary", { size: "lg" })], { fill: "primary", align: "center", gap: 5 }) },
      { name: "Card", layers: section("Call to action", [row("Card", [column("Words", [text("Headline", "h3", { level: 2 }), text("Body", "body")], { gap: 2, width: "fill" }), button("Button", "primary", { size: "lg" })], { gap: 6, pad: 8, radius: "lg", fill: "primary/8" })], { pad: [8, 0] }) },
    ],
  },
  {
    key: "contact-form", name: "Contact form", what: "a way to write to the business",
    ways: [
      { name: "Stacked", layers: section("Contact", [text("Title", "h2"), text("Intro", "lead"), column("Form", [field("text", "Name"), field("email", "Email"), field("textarea", "Message"), button("Button")], { tag: "form", gap: 4, width: 560 })], { gap: 5 }) },
      { name: "Beside", layers: section("Contact", [row("Columns", [
        column("Words", [text("Title", "h2"), text("Intro", "lead"), list("Details", row("Detail", [{ icon: "mail", name: "Icon", slot: "icon", color: "primary" }, text("Words", "body")], { gap: 3, collapse: "never" }), { gap: 3 })], { gap: 5, width: "fill" }),
        column("Form", [field("text", "Name"), field("email", "Email"), field("textarea", "Message"), button("Button")], { tag: "form", gap: 4, width: "fill", pad: 7, radius: "lg", fill: "neutral/8" }),
      ], { gap: 8, align: "start" })]) },
    ],
  },
  {
    key: "newsletter", name: "Newsletter", what: "a sign-up for the business's emails",
    ways: [
      { name: "Stacked", layers: section("Newsletter", [text("Title", "h3", { align: "center", level: 2 }), text("Body", "body", { align: "center" }), row("Form", [field("email", "Email", { width: "fill" }), button("Button")], { tag: "form", gap: 3, width: 520, align: "end" }), text("Small print", "small", { align: "center" })], { align: "center", gap: 4, pad: [8, 0] }) },
      { name: "Inline", layers: section("Newsletter", [row("Columns", [column("Words", [text("Title", "h3", { level: 2 }), text("Body", "body")], { gap: 2, width: "fill" }), row("Form", [field("email", "Email", { width: "fill" }), button("Button")], { tag: "form", gap: 3, width: "fill", align: "end" })], { gap: 8, pad: 7, radius: "lg", fill: "neutral/8" })], { pad: [8, 0] }) },
    ],
  },
  {
    key: "footer", name: "Footer", what: "the foot of every page: the logo, links and small print",
    ways: [
      { name: "Simple", layers: { stack: "column", name: "Footer", tag: "footer", width: "page", pad: [8, 0], gap: 6, fill: "text", children: [
        row("Top", [logo({ width: 112 }), navLinks({ wrap: true })], { justify: "between", gap: 6 }), { divider: true, name: "Line" }, text("Small print", "small")] } },
      { name: "Columns", layers: { stack: "column", name: "Footer", tag: "footer", width: "page", pad: [9, 0], gap: 7, fill: "text", children: [
        row("Top", [column("Brand", [logo({ width: 112 }), text("Body", "small")], { gap: 3, width: 320 }),
          gridList("Columns", 3, column("Column", [text("Title", "label"), list("Links", { stack: "column", name: "Link", slot: "link", children: [text("Label", "small")] }, { gap: 2 })], { gap: 3 }), { width: "fill", gap: 6 })], { gap: 8, align: "start" }),
        { divider: true, name: "Line" }, text("Small print", "small")] } },
    ],
  },
  {
    key: "product-card", name: "Product card", what: "one thing for sale: its picture, name, price and a button",
    ways: [{ name: "Card", layers: { stack: "column", name: "Product", gap: 3, width: 320, children: [picture("Picture", "1:1"), text("Name", "h4", { level: 2 }), text("Price", "label"), text("Body", "small"), button("Button", "primary", { width: "fill" })] } }],
  },
  {
    key: "cart-summary", name: "Cart summary", what: "what is in a cart, the total, and the way to pay",
    ways: [{ name: "Card", layers: { stack: "column", name: "Cart", gap: 4, pad: 6, width: 400, radius: "lg", border: "neutral", children: [
      text("Title", "h4", { level: 2 }), list("Items", row("Item", [text("Name", "body", { measure: "none" }), text("Price", "label")], { justify: "between", collapse: "never" }), { gap: 2 }),
      { divider: true, name: "Line" }, row("Total", [text("Total label", "label"), text("Total", "h4", { level: 0 })], { justify: "between", collapse: "never" }), button("Button", "primary", { width: "fill" })] } }],
  },
  {
    key: "sign-in", name: "Sign in", what: "a form to sign in to an account",
    ways: [{ name: "Card", layers: { stack: "column", name: "Sign in", tag: "form", gap: 4, pad: 7, width: 420, radius: "lg", shadow: "md", fill: "background", children: [
      text("Title", "h3", { level: 1 }), text("Body", "body"), field("email", "Email"), field("text", "Password"), button("Button", "primary", { width: "fill" }), button("Second button", "ghost")] } }],
  },
  {
    key: "app-bar", name: "App bar", what: "the top of an app's screen: back, its title and an action",
    ways: [{ name: "Bar", layers: { stack: "row", name: "App bar", tag: "header", pad: [3, 4], gap: 3, align: "center", justify: "between", width: "fill", collapse: "never", children: [
      { icon: "chevron-left", name: "Back" }, text("Title", "h4", { align: "center", level: 1 }), { icon: "settings", name: "Action", slot: "action" }] } }],
  },
  {
    key: "tab-bar", name: "Tab bar", what: "an app's tabs, along the foot of its screen",
    ways: [{ name: "Bar", layers: { stack: "row", name: "Tab bar", tag: "nav", slot: "tabs", list: true, pad: [3, 4], justify: "between", width: "fill", border: "neutral", collapse: "never", children: [
      column("Tab", [{ icon: "house", name: "Icon", slot: "icon" }, text("Label", "small")], { gap: 1, align: "center" })] } }],
  },
  {
    key: "empty-state", name: "Empty state", what: "what a screen says when it has nothing in it yet",
    ways: [{ name: "Centred", layers: { stack: "column", name: "Empty", gap: 4, pad: 8, align: "center", width: "fill", children: [
      { icon: "sparkles", name: "Icon", slot: "icon", color: "primary", size: "lg" }, text("Title", "h4", { align: "center", level: 2 }), text("Body", "body", { align: "center", measure: "narrow" }), button("Button")] } }],
  },
];

/** A block's ref: what a page's layer names it by. */
export const blockRef = (key: string) => `block:${key}`;
let built: Map<string, ComponentDef> | null = null;
/** Every block, made whole once: ids within each way, every property checked. */
export function blocks(): Map<string, ComponentDef> {
  if (built) return built;
  built = new Map();
  for (const b of SOURCES) {
    const ways = b.ways.map((w) => ({ name: w.name, layers: makeLayer(w.layers, { id: nextIdFrom(undefined), at: `The ${b.name} block, ${w.name}` }) as Layer }));
    built.set(b.key, { id: blockRef(b.key), name: b.name, ways, props: b.props });
  }
  return built;
}
/** A block by its ref (block:hero), its key (hero) or its name (Call to action). */
export function findBlock(ref: string): ComponentDef | null {
  const r = ref.trim().toLowerCase().replace(/^block:/, "");
  const all = blocks();
  return all.get(r) ?? all.get(r.replace(/\s+/g, "-")) ?? [...all.values()].find((b) => b.name.toLowerCase() === r) ?? null;
}
/** What a block is for, in a few words. */
export const blockWhat = (key: string) => SOURCES.find((b) => b.key === key.replace(/^block:/, ""))?.what ?? "";
/** The blocks, each in one line: its ref, ways and slots, for a model choosing one. */
export function blockLines(): string[] {
  return [...blocks().values()].map((b) => `${b.id} (${b.name}): ${blockWhat(b.id)}. Ways: ${b.ways.map((w) => w.name).join(", ")}. Slots: ${slotWords(slotsOf(b))}`);
}
/** Slots in words: a list's items in brackets. */
export function slotWords(slots: SlotInfo[]): string {
  return slots.map((x) => (x.kind === "list" ? `${x.name} [${slotWords(x.item ?? [])}]` : `${x.name} (${x.kind})`)).join(", ") || "none";
}
