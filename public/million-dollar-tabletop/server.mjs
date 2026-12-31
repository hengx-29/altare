import { createApplication, lanAddresses } from "./server/http.mjs";
const arg = process.argv.find((v) => v.startsWith("--port="));
const port = Number(arg?.slice(7) || process.env.PORT || 5173);
const { server } = createApplication();
server.on("error", (e) => {
  console.error(
    e.code === "EADDRINUSE"
      ? `端口${port}已占用。可使用 node server.mjs --port=5174`
      : e.message,
  );
  process.exitCode = 1;
});
const host =
  process.argv.find((v) => v.startsWith("--host="))?.slice(7) || process.env.HOST || "0.0.0.0";
server.listen(port, host, () =>
  console.log(
    `\n  百万美金 · 自动演示 / 局域网对战\n  本机打开 http://127.0.0.1:${port}/play.html\n${
      host === "0.0.0.0"
        ? lanAddresses(port)
            .map((url) => "  朋友打开 " + url)
            .join("\n")
        : ""
    }\n  同一局域网内使用，不需公网服务。Ctrl+C关闭。\n`,
  ),
);
