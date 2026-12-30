import { runInNewContext } from "node:vm";
import { startServer } from "../src/server/index.js";

// The page served for a project is run against a small stand-in for the browser's document, fed one `board` event, and
// the elements it built are read back.
export type Node = {
  tag: string;
  className: string;
  textContent: string;
  hidden: boolean;
  children: Node[];
  dataset: Record<string, string>;
  style: Record<string, string>;
  attrs: Record<string, string>;
  [key: string]: unknown;
};

function fakeNode(tag: string): Node {
  const node: Node = {
    tag,
    className: "",
    hidden: false,
    children: [],
    dataset: {},
    style: {},
    attrs: {},
    get textContent() {
      return (this as Node).children.length ? (this as Node).children.map((c) => c.textContent).join("") : String(own);
    },
    set textContent(v: string) {
      (this as Node).children = [];
      own = v;
    },
    get firstChild() {
      return node.children[0];
    },
    append(...items: (Node | string)[]) {
      for (const i of items) node.children.push(typeof i === "string" ? textNode(i) : i);
    },
    setAttribute(k: string, v: string) {
      node.attrs[k] = v;
    },
    getAttribute: (k: string) => node.attrs[k] ?? null,
    addEventListener() {},
    classList: {
      toggle(c: string, on?: boolean) {
        const set = new Set(node.className.split(" ").filter(Boolean));
        if (on ?? !set.has(c)) set.add(c);
        else set.delete(c);
        node.className = [...set].join(" ");
      },
    },
    querySelector: () => fakeNode("div"),
    querySelectorAll: () => [],
  };
  let own = "";
  return node;
}
const textNode = (text: string): Node => Object.assign(fakeNode("#text"), { textContent: text });
export const all = (n: Node): Node[] => [n, ...n.children.flatMap(all)];

async function pageScript(): Promise<string> {
  const server = await startServer(0, { view: () => ({}), projects: () => [] });
  try {
    const html = await (await fetch(`http://127.0.0.1:${server.port}/shop-app`)).text();
    return /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
  } finally {
    await server.close();
  }
}

/** Runs the page (for project shop-app by default), sends it one board, and returns the page's root element. */
export async function drawBoard(view: unknown, pathname = "/shop-app", kind = "board"): Promise<Node> {
  return (await drawPage(view, pathname, kind)).root;
}

/** Like drawBoard, and also returns the browser tab's title the page set. */
export async function drawPage(view: unknown, pathname: string, kind: string): Promise<{ root: Node; title: string }> {
  const root = fakeNode("main");
  const listeners: Record<string, (e: { data: string }) => void> = {};
  const document = {
    title: "",
    createElement: fakeNode,
    getElementById: () => root,
    querySelector: () => null,
  };
  runInNewContext(await pageScript(), {
    document,
    location: { pathname },
    localStorage: { getItem: () => null, setItem() {} },
    EventSource: class {
      addEventListener(kind: string, fn: (e: { data: string }) => void) {
        listeners[kind] = fn;
      }
    },
    setInterval: () => 0,
    window: {},
  });
  listeners[kind]?.({ data: JSON.stringify(view) });
  return { root, title: document.title };
}
