import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Test from "@alchemy.run/test/Bun"
import * as Alchemy from "alchemy"
import * as Secrets from "alchemy/Secrets"
import * as State from "alchemy/State"
import { ConfigProvider, Context, Effect, Layer } from "effect"
import { ChildProcess } from "effect/process"
import { PORT, CCAL_API_KEY, GOOGLE_ENV, CMAIL_ENV, TURNSTILE_ENV } from "../../playwright.config"
import { captureResourceLog } from "@alchemy.run/test/Core"
import { BunHttpServer } from "@effect/platform-bun"
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http"
import * as NetAddress from "effect/net/NetAddress"
import Worker from "../../src/worker/index"

const options = { providers: Cloudflare.providers(), state: State.localState(), dev: true, stage: "e2e" }
const { test, beforeAll, afterAll, deploy, destroy } = Test.make(options)

const stack = Alchemy.Stack(
  "ccal",
  {
    ...options,
    secrets: [
      ConfigProvider.layer(ConfigProvider.fromEnvRecord({
        DEV_PORT: String(PORT), CCAL_API_KEY, ENABLE_TEST_CLOCK: "true",
        ...GOOGLE_ENV, ...CMAIL_ENV, ...TURNSTILE_ENV,
      })),
      Secrets.ProcessEnv({ disabled: true }),
    ],
  },
  Effect.gen(function* stack() {
    const worker = yield* Worker
    return { url: worker.url }
  })
)

export const ready = beforeAll(
  Effect.gen(function* setup() {
    const build = yield* ChildProcess.make("bun", ["run", "build"], {
      extendEnv: true, env: TURNSTILE_ENV,
      stdin: "ignore", stdout: "inherit", stderr: "inherit", forceKillAfter: "5 seconds",
    })
    if ((yield* build.exitCode) !== 0) {
      return yield* Effect.die("UI build failed")
    }
    const logs = yield* captureResourceLog("Worker")
    const route = HttpRouter.add("GET", "/logs", logs.pipe(Effect.map((lines) => HttpServerResponse.text(lines))))
    const context = yield* Layer.build(HttpRouter.serve(route, { disableLogger: true, disableListenLog: true }).pipe(
      Layer.provideMerge(BunHttpServer.layer({ hostname: "127.0.0.1", port: 0 }))
    ))
    const { address } = Context.get(context, HttpServer.HttpServer)
    if (!NetAddress.isInetAddress(address)) {
      return yield* Effect.die("Expected a local HTTP server")
    }
    yield* deploy(stack)
    return `http://127.0.0.1:${address.port}/logs`
  })
)

afterAll(destroy(stack))

test("Playwright", Effect.gen(function* browser() {
  const child = yield* ChildProcess.make("bunx", ["playwright", "test"], {
    extendEnv: true,
    env: { BASE_URL: "", CCAL_TEST_LOG: yield* ready },
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
    forceKillAfter: "5 seconds",
  })
  const code = yield* child.exitCode
  if (code !== 0) {
    return yield* Effect.die(`Playwright exited with ${code}`)
  }
  return yield* Effect.void
}).pipe(Effect.scoped), { timeout: 180_000 })
