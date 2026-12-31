#!/usr/bin/env bash
# Tests what deploy.sh does with the key of the seals, without Azure: `az` is a stand-in that answers with files and notes
# down what it was asked. The keys are made here and thrown away.
set -euo pipefail

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$(dirname "$0")/deploy.sh" "$work/"
mkdir "$work/bin"
printf '#!/usr/bin/env bash\n' | tee "$work/run-tools.sh" "$work/check-demo.sh" >/dev/null

cat >"$work/bin/az" <<'STUB'
#!/usr/bin/env bash
echo "az $*" >>"$STATE/calls"
case "$1 $2 ${3:-}" in
  'group exists '*) if [ -e "$STATE/app.json" ]; then echo true; else echo false; fi ;;
  'containerapp list '*) echo stockpilot ;;
  'containerapp show '*) cat "$STATE/app.json" ;;
  'containerapp secret show') cat "$STATE/key" ;;
  'deployment group create')
    for argument; do
      case "$argument" in
        @*) cp "${argument#@}" "$STATE/parameters.json" ;;
        integrityTrustedKeys=*) echo "${argument#*=}" >"$STATE/trusted.json" ;;
      esac
    done
    echo '{}' ;;
esac
STUB
chmod +x "$work"/*.sh "$work/bin/az"

# `genpkey -outform DER` is PKCS#8 or not depending on the version of OpenSSL; `pkcs8 -topk8` always is.
new_key() {
  openssl genpkey -algorithm EC -pkeyopt "ec_paramgen_curve:${1:-P-256}" | openssl pkcs8 -topk8 -nocrypt -outform DER | base64 -w0
}
# The same key in the older format of its kind.
sec1_of() { printf %s "$1" | base64 -d | openssl ec -inform DER -outform DER 2>/dev/null | base64 -w0; }
public_of() { printf %s "$1" | base64 -d | openssl pkey -inform DER -pubout -outform DER | base64 -w0; }

# An Azure without the demo, or with an app that has this key and these public keys.
state() {
  rm -rf "$work/state" && mkdir "$work/state"
  if [ $# -eq 0 ]; then return; fi
  printf %s "$1" >"$work/state/key"
  jq -n --arg key "$1" --args '{properties: {
      configuration: {secrets: (if $key == "" then [] else [{name: "integrity-key"}] end)},
      template: {containers: [{image: "app:1", env: ($ARGS.positional | to_entries | map({name: "Integrity__TrustedPublicKeys__\(.key)", value}))}]}}}' \
    "${@:2}" >"$work/state/app.json"
}
deploy() {
  env "$@" STATE="$work/state" PATH="$work/bin:$PATH" ALERT_EMAIL=nobody@example.com GITHUB_REPOSITORY=owner/name \
    GITHUB_SUBJECT=none "$work/deploy.sh" >"$work/state/output" 2>&1
}
fail() {
  echo "FAILED: $1" >&2
  exit 1
}
sent() { jq -r .integrityKey.value "$work/state/parameters.json"; }
never_shown() {
  local key
  for key; do
    if grep -qsF -- "$key" "$work/state/output" "$work/state/calls"; then fail "$name: a private key was shown"; fi
  done
}
deploys() { # what it tests, the key that must arrive, the public keys that must arrive, variables...
  name=$1
  deploy "${@:4}" || fail "$name: it did not deploy: $(cat "$work/state/output")"
  [ "$(sent)" = "$2" ] || fail "$name: another key arrived"
  [ "$(jq -c . "$work/state/trusted.json")" = "$3" ] || fail "$name: other public keys arrived"
  never_shown "$2"
  echo "ok: $name"
}
refuses() { # what it tests, what it must say, variables...
  name=$1
  if deploy "${@:3}"; then fail "$name: it deployed"; fi
  grep -qF -- "$2" "$work/state/output" || fail "$name: it said something else: $(cat "$work/state/output")"
  if grep -qE 'az (deployment|group create)' "$work/state/calls" 2>/dev/null; then fail "$name: it changed something"; fi
  echo "ok: $name"
}

a=$(new_key)
b=$(new_key)
old=$(public_of "$(new_key)")

state
refuses 'the first time, without a key' 'is missing'
state
deploys 'the first time, with one' "$a" '[]' INTEGRITY_KEY="$a"
state "$a" "$old"
deploys 'again, without the variable: it keeps the key and the public ones' "$a" "[\"$old\"]"
state "$a" "$old"
deploys 'again, with the same' "$a" "[\"$old\"]" INTEGRITY_KEY="$a"
state "$a"
refuses 'another key by mistake' 'is not the key that the app has' INTEGRITY_KEY="$b"
never_shown "$a" "$b"
state "$a" "$old"
deploys 'another key on purpose: the previous one is still trusted' "$b" "[\"$old\",\"$(public_of "$a")\"]" INTEGRITY_KEY="$b" ROTATE_INTEGRITY_KEY=yes
never_shown "$a"
state ''
refuses 'an app without a key' 'is missing'
state ''
deploys 'an app that gets its first key' "$a" '[]' INTEGRITY_KEY="$a"
# The command of docs/deploy.md for the Cloud Shell.
if command -v pwsh >/dev/null; then
  net=$(pwsh -NoProfile -Command '[Convert]::ToBase64String([Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve]::CreateFromValue("1.2.840.10045.3.1.7")).ExportPkcs8PrivateKey())' | tr -d '\r')
  state
  deploys 'the first time, with a key made by .NET' "$net" '[]' INTEGRITY_KEY="$net"
elif [ -n "${CI:-}" ]; then
  fail 'CI has no pwsh to make a key with .NET'
else
  echo 'skipped: a key made by .NET, because there is no pwsh'
fi
state "$a"
: >"$work/state/key"
refuses 'a key that cannot be read' 'cannot be read'
for wrong in 'not a key' "$(new_key P-384)" "$(public_of "$a")" "${a:0:60}"; do
  state
  refuses 'something that is not a P-256 private key' 'is not a P-256 private key' INTEGRITY_KEY="$wrong"
done
sec1=$(sec1_of "$a")
case "$(printf %s "$sec1" | base64 -d | od -An -v -tx1 | tr -d ' \n')" in
  30??0201010420*) ;;
  *) fail 'the key in SEC1 is not in SEC1' ;;
esac
state
refuses 'a good key in SEC1 instead of PKCS#8' 'is not a P-256 private key in PKCS#8' INTEGRITY_KEY="$sec1"
[ ! -e "$work/state/calls" ] || fail "$name: it asked Azure for something"
never_shown "$sec1"
