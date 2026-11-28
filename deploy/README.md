# Deploy com systemd

Units que mantêm o ES-Chat sempre no ar nesta máquina.

## Instalar

```bash
sudo cp deploy/eschat.service deploy/eschat-tunnel.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now eschat eschat-tunnel
```

## Operar

```bash
systemctl status eschat eschat-tunnel
journalctl -u eschat -f
journalctl -u eschat-tunnel -f
systemctl restart eschat        # recompila o frontend e reinicia
```

## Como funciona

| Unit | O que faz |
|---|---|
| `eschat.service` | `npm run build` (ExecStartPre) e depois `npm run dev` com `NODE_ENV=production`, `PORT=80`, `HOST=127.0.0.1`. Serve o `dist/` estático. |
| `eschat-tunnel.service` | `cloudflared tunnel --config /root/.cloudflared/config.yml run eschat`, com ingress para `http://127.0.0.1:80`. |

Ambos usam `Restart=always`, portanto voltam sozinhos após crash ou reboot.

> Para desenvolvimento, rode manualmente com `PORT=80 HOST=127.0.0.1 npm run dev`
> (sem `NODE_ENV=production`) — nesse caso o vite atende em modo dev com HMR.
> Pare o serviço antes: `sudo systemctl stop eschat`, senão os dois disputam a porta 80.
