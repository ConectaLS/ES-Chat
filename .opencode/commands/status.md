---
description: Diagnóstico de saúde: serviços systemd, portas e site público
---

Faça um diagnóstico de saúde do ES-Chat em produção e apresente em tabela:

```bash
systemctl is-active eschat eschat-tunnel
ss -tlnp | grep -E ':80|:3000'
curl -s -o /dev/null -w "local %{http_code}\n" http://127.0.0.1:80/
curl -s -o /dev/null -w "publico %{http_code}\n" https://eschat.projetols.site/
journalctl -u eschat -n 15 --no-pager
journalctl -u eschat-tunnel -n 15 --no-pager | grep -iE "err|fail" | tail -5
```

Se algo falhou, diagnostique a causa e proponha o conserto (não aplique sem pedir).

$ARGUMENTS
