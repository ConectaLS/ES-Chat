---
description: Publica mudanças no site (build + restart do serviço + verificação)
---

Publique as mudanças do working tree em https://eschat.projetols.site:

1. Confira o que vai ao ar: `git status --short`
2. `npm run lint && npm run build`
3. `sudo systemctl restart eschat`
4. Aguarde ~15s e verifique: `curl -s -o /dev/null -w "%{http_code}\n" https://eschat.projetols.site/` (esperado: 200)
5. Se o build ou o serviço falharem, mostre o log (`journalctl -u eschat -n 40`) e **pare** — não tente `git push`.

Alteração solicitada: $ARGUMENTS
