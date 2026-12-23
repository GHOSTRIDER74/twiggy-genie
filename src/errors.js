import { z } from "zod";
import { Problem } from "./catalog.js";

// Restrict diagnostics to controlled fields. Exception messages can include
// provider payloads, SQL, credentials, or raw input.
export function report(req, code) {
  console.error(
    JSON.stringify({ event: "request_failed", requestId: req.requestId, code }),
  );
}

export function failure(err, req) {
  if (err instanceof Problem) return err;
  if (err instanceof z.ZodError)
    return new Problem(
      "INPUT",
      err.issues
        .slice(0, 4)
        .map((issue) => {
          const field = issue.path
            .filter(
              (key) => typeof key === "string" && /^[a-z_]{1,32}$/i.test(key),
            )
            .join(".");
          return (
            (field || "Request") +
            " " +
            (issue.code === "custom" || issue.code === "unrecognized_keys"
              ? "is invalid"
              : issue.message)
          );
        })
        .join(", ")
        .slice(0, 400),
      400,
    );
  if (
    ["entity.parse.failed", "request.aborted", "request.size.invalid"].includes(
      err?.type,
    )
  )
    return new Problem("BODY", "Invalid JSON request.", 400);
  if (err?.type === "entity.too.large")
    return new Problem("BODY", "Request exceeds 24 KB.", 413);
  if (["encoding.unsupported", "charset.unsupported"].includes(err?.type))
    return new Problem("BODY", "Unsupported request encoding.", 415);
  if (err instanceof URIError && err.status === 400)
    return new Problem("INPUT", "Invalid request path.", 400);
  if (err?.code?.startsWith?.("ERR_SQLITE")) {
    report(req, "STORAGE");
    return new Problem(
      "STORAGE",
      "Storage unavailable. Check the cart and orders before retrying.",
      503,
    );
  }
  report(req, "INTERNAL");
  return new Problem(
    "INTERNAL",
    "Something went wrong. Check your cart and orders before retrying.",
    500,
  );
}

export function handleError(err, req, res, next) {
  const { code, message, status } = failure(err, req);
  if (res.headersSent) return res.destroy();
  if (status === 401) res.set("WWW-Authenticate", "Bearer");
  if (status === 503) res.set("Retry-After", "5");
  res.status(status).json({ code, message, requestId: req.requestId });
}
