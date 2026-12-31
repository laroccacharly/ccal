// The Bun suite captures the Worker's sidecar output for this run only.
export const workerLogLinesSince = async (_since: number): Promise<string[]> => {
  const url = process.env.CCAL_TEST_LOG
  if (url === undefined) {
    throw new Error("Run the local Worker with bun run test:e2e")
  }
  const response = await fetch(url)
  const lines = await response.text()
  return lines.split("\n")
}
