import type { SourceReadAdapter } from "./scoped-reads.js";

/** The browser methods needed to render a page in an isolated local context. */
export interface ReadOnlyBrowser {
  newContext(options: {
    offline: true;
    javaScriptEnabled: false;
    acceptDownloads: false;
    serviceWorkers: "block";
  }): Promise<{
    newPage(): Promise<{
      goto(
        url: string,
        options: { waitUntil: "domcontentloaded" },
      ): Promise<unknown>;
      locator(selector: string): { innerText(): Promise<string> };
    }>;
    route(
      pattern: string,
      handle: (route: {
        request(): {
          url(): string;
          method(): string;
          isNavigationRequest(): boolean;
        };
        fulfill(options: {
          status: number;
          headers: Record<string, string>;
          body: string;
        }): Promise<void>;
        abort(): Promise<void>;
      }) => Promise<void>,
    ): Promise<void>;
    close(): Promise<void>;
  }>;
}

/** Read a UTF-8 response with a strict limit, including streamed responses. */
export async function readBoundedResponseText(
  response: Response,
  maximumBytes: number,
): Promise<string> {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1) {
    throw new RangeError("Invalid response size limit");
  }
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > maximumBytes
  ) {
    await response.body?.cancel();
    throw new Error("Response unavailable or too large");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  const chunks: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) throw new Error("Response is too large");
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } catch (error) {
    await reader.cancel();
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Load one granted document through trusted HTTP egress, then render offline. */
export function createReadOnlyBrowserAdapter(options: {
  readonly browser: ReadOnlyBrowser;
  /** Supply an egress-controlled fetch implementation. */
  readonly fetchPage: typeof fetch;
  /** Enable HTTP loopback for explicitly configured sandbox fixtures. */
  readonly allowLoopbackHttp?: boolean;
}): SourceReadAdapter {
  const { browser, fetchPage, allowLoopbackHttp } = options;
  const renderUrl = "https://agentplat-source.invalid/";
  return async ({ target, signal, maximumBytes }) => {
    const url = new URL(target);
    const sandbox =
      allowLoopbackHttp &&
      url.protocol === "http:" &&
      url.hostname === "127.0.0.1";
    if (
      (url.protocol !== "https:" && !sandbox) ||
      url.username ||
      url.password ||
      url.hash
    ) {
      throw new Error("Invalid browser target");
    }
    const response = await fetchPage(url, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      signal,
      headers: { accept: "text/html, text/plain" },
    });
    const mimeType = response.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase();
    if (mimeType !== "text/html" && mimeType !== "text/plain") {
      await response.body?.cancel();
      throw new Error("Unsupported browser content type");
    }
    const document = await readBoundedResponseText(response, maximumBytes);
    signal.throwIfAborted();
    if (mimeType === "text/plain") return { text: document };
    const context = await browser.newContext({
      offline: true,
      javaScriptEnabled: false,
      acceptDownloads: false,
      serviceWorkers: "block",
    });
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= context.close());
    const abort = () => {
      void close().catch(() => undefined);
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      signal.throwIfAborted();
      let served = false;
      await context.route("**/*", async (route) => {
        const request = route.request();
        if (
          served ||
          request.url() !== renderUrl ||
          request.method() !== "GET" ||
          !request.isNavigationRequest()
        ) {
          await route.abort();
          return;
        }
        served = true;
        await route.fulfill({
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy":
              "default-src 'none'; sandbox; base-uri 'none'; form-action 'none'",
          },
          body: document,
        });
      });
      const page = await context.newPage();
      await page.goto(renderUrl, { waitUntil: "domcontentloaded" });
      return { text: await page.locator("body").innerText() };
    } finally {
      signal.removeEventListener("abort", abort);
      await close();
    }
  };
}
