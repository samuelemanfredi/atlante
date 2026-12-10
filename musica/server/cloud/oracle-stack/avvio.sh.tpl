#!/bin/bash
# Atlante nel cloud: il primo avvio della macchina (cloud-init, dallo stack di Oracle). Scrive l'abbinamento con il Mac
# (segreto e indirizzo pubblico, controllati dalle regole di variables.tf) e installa Atlante senza domande.
mkdir -p /etc/atlante
umask 077
cat > /etc/atlante/collega.env <<'FINE'
ATLANTE_SEGRETO=${segreto}
ATLANTE_MAC_PUBBLICO=${mac}
FINE
for tentativo in 1 2 3 4 5 6 7 8 9 10; do
  curl -fsSL "${installa}" -o /root/atlante-installa.sh && break
  sleep 30
done
bash /root/atlante-installa.sh --automatico > /var/log/atlante-installa.log 2>&1
