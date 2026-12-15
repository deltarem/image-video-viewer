// Runs in the browser before the app's own code (Next.js instrumentation-client).
//
// zod speeds up object checks by compiling them with `new Function`, and finds out whether it may
// by trying it once when the first object schema is defined. The content security policy (spec 13)
// forbids that, and reports the attempt as a violation even though zod catches the error. The
// editor's schemas are defined in the page, so zod is told not to try.
import { z } from "zod";

z.config({ jitless: true });
