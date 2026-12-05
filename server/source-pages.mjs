// A deployment can supply the optional reviewed source excerpts.
/**
 * @param {Request} request
 * @param {()=>Promise<Record<string, (string|{text?:string})[]>|null>|Record<string, (string|{text?:string})[]>|null} loadLibrary
 */
export async function sourcePageResponse(request, loadLibrary) {
  if (!["GET", "HEAD"].includes(request.method))
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  const params = new URL(request.url).searchParams;
  const file = params.get("file");
  if (!file || file.length > 220)
    return new Response("Choose a source document.", { status: 400 });
  const library = await loadLibrary();
  const pages = library && Object.hasOwn(library, file) ? library[file] : null;
  if (!Array.isArray(pages) || !pages.length)
    return new Response("This source is unavailable in the library.", {
      status: 404,
    });
  const requested = Number(params.get("page"));
  const page = Number.isSafeInteger(requested)
    ? Math.max(1, Math.min(pages.length, requested))
    : 1;
  const entry = pages[page - 1];
  const payload = {
    page,
    pageCount: pages.length,
    text: typeof entry === "string" ? entry : entry?.text || "",
  };
  const headers = {
    "Cache-Control": "private, no-cache",
    "Content-Type": "application/json; charset=utf-8",
  };
  return new Response(
    request.method === "HEAD" ? null : JSON.stringify(payload),
    { headers },
  );
}
