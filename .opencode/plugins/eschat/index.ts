import { Plugin } from "@opencode/plugin";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

const SITE = "https://eschat.projetols.site/";

async function sh(cmd: string, args: string[]): Promise<string> {
  try {
    const { stdout, stderr } = await run(cmd, args, { timeout: 15_000 });
    return (stdout || stderr).trim();
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message: string };
    return (e.stdout || e.stderr || e.message).trim();
  }
}

export default Plugin.define({
  id: "eschat",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "eschat",
        description: "Saúde do ES-Chat em produção (serviços, túnel, site)",
      });
      editor.add({
        name: "status",
        description:
          "Checa os serviços systemd (eschat, eschat-tunnel), a porta 80 e o HTTP do site público. " +
          "Use antes/depois de um deploy ou quando o site parecer fora do ar.",
        input: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        options: { namespace: "eschat", codemode: true },
        execute: async () => {
          const [svc, tunnel, port, site] = await Promise.all([
            sh("systemctl", ["is-active", "eschat"]),
            sh("systemctl", ["is-active", "eschat-tunnel"]),
            sh("bash", ["-lc", "ss -tlnp 2>/dev/null | grep -c ':80 '"]),
            sh("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "--max-time", "10", SITE]),
          ]);
          const ok = svc === "active" && tunnel === "active" && site === "200";
          return {
            content: [
              `site: ${SITE} -> ${site}`,
              `eschat.service: ${svc}`,
              `eschat-tunnel.service: ${tunnel}`,
              `porta 80 com listener: ${port === "0" ? "não" : "sim"}`,
              `geral: ${ok ? "SAUDÁVEL" : "PROBLEMA DETECTADO"}`,
            ].join("\n"),
          };
        },
      });
    });
  },
});
