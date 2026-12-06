#!/bin/bash
# Atlante nel cloud gratuito: crea la macchina su Oracle Cloud («Always Free») e ci installa Atlante.
# Si lancia in Oracle Cloud Shell (l'icona >_ in alto a destra nella console di Oracle) con una riga sola:
#
#   curl -fsSL https://raw.githubusercontent.com/samuelemanfredi/atlante/main/musica/server/cloud/oracle.sh | bash
#
# Crea solo risorse gratuite per sempre, nella regione di casa dell'account: una rete e una macchina Arm (2 processori,
# 12 GB di memoria) con un disco da 200 GB, il massimo gratuito. Poi entra nella macchina e lancia installa.sh, che alla
# fine scrive il link per collegarla a Tailscale. Si può rilanciare quando si vuole: quello che c'è già resta.
# Se Oracle non ha macchine Arm libere in quel momento («Out of host capacity», capita) riprova da solo ogni minuto.
set -uo pipefail

NOME=atlante
FORMA=VM.Standard.A1.Flex
OCPU=${ATLANTE_OCPU:-2}                 # il gratuito per sempre è 2 processori Arm e 12 GB di memoria in tutto
MEMORIA=${ATLANTE_MEMORIA_GB:-12}
DISCO=${ATLANTE_DISCO_GB:-200}          # e 200 GB di disco in tutto
CHIAVE=${ATLANTE_CHIAVE:-$HOME/.ssh/atlante}
INSTALLA=${ATLANTE_INSTALLA_URL:-https://raw.githubusercontent.com/samuelemanfredi/atlante/main/musica/server/cloud/installa.sh}
ATTESA_MAX=${ATLANTE_ATTESA_MAX:-14400} # per quanto riprova se Oracle non ha macchine Arm libere (secondi)
PAUSA=${ATLANTE_PAUSA:-60}              # tra un tentativo e l'altro

passo() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
errore() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
vuoto() { [ -z "$1" ] || [ "$1" = null ] || [ "$1" = None ]; }

command -v oci >/dev/null 2>&1 || errore "Questo script va lanciato in Oracle Cloud Shell: qui manca il comando «oci»."
command -v python3 >/dev/null 2>&1 || errore "Manca python3."

passo "Account"
T=${OCI_TENANCY:-}
if vuoto "$T" && [ -n "${OCI_CS_USER_OCID:-}" ]; then
  T=$(oci iam user get --user-id "$OCI_CS_USER_OCID" --query 'data."compartment-id"' --raw-output 2>/dev/null)
fi
vuoto "$T" && errore "Non trovo l'account (OCI_TENANCY): apri Cloud Shell dalla console di Oracle e rilancia."
CASA=$(oci iam region-subscription list --tenancy-id "$T" --query 'data[?"is-home-region"] | [0]."region-name"' --raw-output 2>/dev/null)
vuoto "$CASA" && CASA=${OCI_REGION:-}
vuoto "$CASA" && errore "Non trovo la regione di casa dell'account."
R=(--region "$CASA")
echo "Regione di casa: $CASA (le risorse gratuite si possono creare solo qui)"

passo "Rete"
VCN=$(oci network vcn list "${R[@]}" -c "$T" --display-name "$NOME-rete" --query 'data[0].id' --raw-output 2>/dev/null)
if vuoto "$VCN"; then
  VCN=$(oci network vcn create "${R[@]}" -c "$T" --display-name "$NOME-rete" --cidr-blocks '["10.0.0.0/16"]' \
        --dns-label atlante --wait-for-state AVAILABLE --query 'data.id' --raw-output) || errore "Rete non creata."
fi
IGW=$(oci network internet-gateway list "${R[@]}" -c "$T" --vcn-id "$VCN" --query 'data[0].id' --raw-output 2>/dev/null)
if vuoto "$IGW"; then
  IGW=$(oci network internet-gateway create "${R[@]}" -c "$T" --vcn-id "$VCN" --is-enabled true \
        --display-name "$NOME-internet" --wait-for-state AVAILABLE --query 'data.id' --raw-output) || errore "Uscita su Internet non creata."
fi
RT=$(oci network vcn get "${R[@]}" --vcn-id "$VCN" --query 'data."default-route-table-id"' --raw-output)
oci network route-table update "${R[@]}" --rt-id "$RT" --force --wait-for-state AVAILABLE \
  --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$IGW\"}]" \
  >/dev/null || errore "Strada verso Internet non impostata."
SL=$(oci network vcn get "${R[@]}" --vcn-id "$VCN" --query 'data."default-security-list-id"' --raw-output)
# Tailscale si collega direttamente (più veloce) se può ricevere sulla porta UDP 41641: si aggiunge alle regole che ci
# sono già (SSH e ping). Se non riesce, Tailscale passa dai suoi server: più lento, ma funziona lo stesso.
REGOLE=$(mktemp)
if oci network security-list get "${R[@]}" --security-list-id "$SL" --query 'data."ingress-security-rules"' >"$REGOLE" 2>/dev/null \
   && python3 - "$REGOLE" <<'PY'
import json, sys
p = sys.argv[1]
regole = json.load(open(p)) or []
def cammello(x):
    if isinstance(x, dict):
        return {k.split("-")[0] + "".join(w[:1].upper() + w[1:] for w in k.split("-")[1:]): cammello(v) for k, v in x.items()}
    return [cammello(v) for v in x] if isinstance(x, list) else x
regole = cammello(regole)
if any(r.get("protocol") == "17" and ((r.get("udpOptions") or {}).get("destinationPortRange") or {}).get("min") == 41641
       for r in regole):
    sys.exit(1)   # c'è già
regole.append({"protocol": "17", "source": "0.0.0.0/0", "isStateless": False, "description": "Tailscale",
               "udpOptions": {"destinationPortRange": {"min": 41641, "max": 41641}}})
json.dump(regole, open(p, "w"))
PY
then
  oci network security-list update "${R[@]}" --security-list-id "$SL" --force --ingress-security-rules "file://$REGOLE" \
    >/dev/null 2>&1 || echo "  (porta di Tailscale non aperta: va bene lo stesso)"
fi
rm -f "$REGOLE"
SUB=$(oci network subnet list "${R[@]}" -c "$T" --vcn-id "$VCN" --display-name "$NOME-sottorete" --query 'data[0].id' --raw-output 2>/dev/null)
if vuoto "$SUB"; then
  SUB=$(oci network subnet create "${R[@]}" -c "$T" --vcn-id "$VCN" --display-name "$NOME-sottorete" \
        --cidr-block 10.0.0.0/24 --dns-label pubblica --route-table-id "$RT" --security-list-ids "[\"$SL\"]" \
        --wait-for-state AVAILABLE --query 'data.id' --raw-output) || errore "Sottorete non creata."
fi

passo "Chiave per entrare nella macchina"
mkdir -p "$(dirname "$CHIAVE")"
[ -f "$CHIAVE" ] || ssh-keygen -q -t ed25519 -N "" -C "atlante-cloud-shell" -f "$CHIAVE" || errore "Chiave non creata."

passo "Macchina (Arm, $OCPU processori, $MEMORIA GB di memoria, disco da $DISCO GB)"
ID=$(oci compute instance list "${R[@]}" -c "$T" --display-name "$NOME" \
     --query 'data[?"lifecycle-state"!=`TERMINATED` && "lifecycle-state"!=`TERMINATING`] | [0].id' --raw-output 2>/dev/null)
vuoto "$ID" && ID=""
if [ -z "$ID" ]; then
  IMG=""
  for V in "24.04" "22.04"; do
    IMG=$(oci compute image list "${R[@]}" -c "$T" --operating-system "Canonical Ubuntu" --operating-system-version "$V" \
          --shape "$FORMA" --sort-by TIMECREATED --sort-order DESC --query 'data[0].id' --raw-output 2>/dev/null)
    vuoto "$IMG" || break
  done
  vuoto "$IMG" && errore "Non trovo Ubuntu per le macchine Arm in questa regione."
  ADS=$(oci iam availability-domain list "${R[@]}" -c "$T" --query 'data[].name' --raw-output |
        python3 -c 'import json, sys; print("\n".join(json.load(sys.stdin)))')
  vuoto "$ADS" && errore "Non trovo i centri dati della regione."
  inizio=$(date +%s)
  while [ -z "$ID" ]; do
    for AD in $ADS; do
      out=$(oci compute instance launch "${R[@]}" -c "$T" --availability-domain "$AD" --shape "$FORMA" \
            --shape-config "{\"ocpus\": $OCPU, \"memoryInGBs\": $MEMORIA}" --image-id "$IMG" --subnet-id "$SUB" \
            --assign-public-ip true --display-name "$NOME" --hostname-label "$NOME" --boot-volume-size-in-gbs "$DISCO" \
            --ssh-authorized-keys-file "$CHIAVE.pub" --query 'data.id' --raw-output 2>&1)
      case "$out" in
        ocid1.instance.*) ID=$out; break ;;
        *[Oo]ut*of*[Cc]apacity*|*OutOfCapacity*|*InternalError*) ;;   # nessuna macchina Arm libera adesso: si riprova
        *TooManyRequests*) sleep "$PAUSA" ;;
        *LimitExceeded*|*[Ll]imit*exceeded*|*QuotaExceeded*)
          errore "Oracle dice che le risorse gratuite sono già usate (un'altra macchina o un altro disco?): $out" ;;
        *) errore "Oracle non ha creato la macchina: $out" ;;
      esac
    done
    [ -n "$ID" ] && break
    if [ $(( $(date +%s) - inizio )) -ge "$ATTESA_MAX" ]; then
      errore "Oracle non ha macchine Arm libere adesso. Rilancia lo stesso comando più tardi: riparte da qui."
    fi
    echo "  Oracle non ha macchine Arm libere in questo momento: riprovo tra $PAUSA secondi (lascia aperta questa finestra)"
    sleep "$PAUSA"
  done
fi
STATO=$(oci compute instance get "${R[@]}" --instance-id "$ID" --query 'data."lifecycle-state"' --raw-output)
if [ "$STATO" = STOPPED ]; then
  oci compute instance action "${R[@]}" --instance-id "$ID" --action START >/dev/null || errore "La macchina non riparte."
fi
oci compute instance get "${R[@]}" --instance-id "$ID" --wait-for-state RUNNING --max-wait-seconds 1200 >/dev/null \
  || errore "La macchina non si è accesa."
IP=$(oci compute instance list-vnics "${R[@]}" --instance-id "$ID" --query 'data[0]."public-ip"' --raw-output)
vuoto "$IP" && errore "La macchina non ha un indirizzo pubblico."
echo "Macchina accesa: $IP"

passo "Installazione di Atlante sulla macchina"
SSH=(ssh -i "$CHIAVE" -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -o ConnectTimeout=10)
for _ in $(seq 1 90); do
  "${SSH[@]}" -o BatchMode=yes "ubuntu@$IP" true 2>/dev/null && break
  sleep 10
done
"${SSH[@]}" -o BatchMode=yes "ubuntu@$IP" true 2>/dev/null || errore "Non riesco a entrare nella macchina ($IP): rilancia tra qualche minuto."
"${SSH[@]}" -t "ubuntu@$IP" "curl -fsSL '$INSTALLA' -o /tmp/atlante-installa.sh && sudo bash /tmp/atlante-installa.sh" \
  || errore "L'installazione si è fermata: rilancia lo stesso comando, riparte da dove era."
passo "Finito"
echo "La macchina nel cloud è pronta e sta copiando la musica dal Mac (lascia il Mac acceso finché non ha finito)."
