#!/usr/bin/env bash
# Validates Peppol BIS files in two steps, by document type:
#   Invoice Response (UBL ApplicationResponse)
#     1. XML Schema: OASIS UBL 2.1 UBL-ApplicationResponse-2.1.xsd, with xmllint
#     2. Schematron: OpenPeppol transaction T111 (Invoice Response 3.x)
#   Invoice (Peppol BIS Billing 3, e.g. packages/ubl/fixtures/demo)
#     1. XML Schema: OASIS UBL 2.1 UBL-Invoice-2.1.xsd
#     2. Schematron: CEN EN 16931 UBL rules, then the PEPPOL BIS Billing 3 rules (PEPPOL-EN16931-UBL)
#   The Schematron rules are the compiled XSLTs shipped in the phive-rules-peppol jar, run with Saxon-HE (XSLT 2).
# Usage:  scripts/validate-invoice-responses.sh setup          download the tools once into $UNKNOT_REFS
#         scripts/validate-invoice-responses.sh FILE.xml ...   validate files (a directory is searched for *.xml)
# Needs: bash, curl, unzip, xmllint, java. $UNKNOT_REFS defaults to ~/unknot-refs.
# Exit status 1 when a file breaks the schema or a fatal/error Schematron rule; warnings are printed.
set -euo pipefail

REFS="${UNKNOT_REFS:-$HOME/unknot-refs}"
UBL="$REFS/ubl21"
TOOLS="$REFS/schematron-tools"
XSD="$UBL/xsd/maindoc/UBL-ApplicationResponse-2.1.xsd"
XSD_INVOICE="$UBL/xsd/maindoc/UBL-Invoice-2.1.xsd"
PHIVE_VERSION="4.7.3"
SCH_VERSION="2026.11"
SCH_DIR="external/schematron/openpeppol/$SCH_VERSION/xslt"
XSLT="$TOOLS/t111/$SCH_DIR/PEPPOLBIS-T111.xslt"
XSLT_CEN="$TOOLS/billing/$SCH_DIR/CEN-EN16931-UBL.xslt"
XSLT_PEPPOL="$TOOLS/billing/$SCH_DIR/PEPPOL-EN16931-UBL.xslt"
CP="$TOOLS/saxon.jar:$TOOLS/xmlresolver.jar:$TOOLS/xmlresolver-data.jar"
MAVEN="https://repo1.maven.org/maven2"

fetch() { # url dest  (Maven Central answers 429 now and then: retry)
  for _ in 1 2 3 4 5; do
    code=$(curl -sS -m 180 -o "$2" -w '%{http_code}' "$1" || true)
    [ "$code" = 200 ] && return 0
    sleep 10
  done
  echo "could not download $1 (HTTP $code)" >&2
  return 1
}

if [ "${1:-}" = setup ]; then
  mkdir -p "$UBL" "$TOOLS"
  [ -f "$XSD" ] && [ -f "$XSD_INVOICE" ] || {
    [ -f "$UBL/UBL-2.1.zip" ] || fetch https://docs.oasis-open.org/ubl/os-UBL-2.1/UBL-2.1.zip "$UBL/UBL-2.1.zip"
    unzip -o -q "$UBL/UBL-2.1.zip" 'xsd/maindoc/UBL-ApplicationResponse-2.1.xsd' 'xsd/maindoc/UBL-Invoice-2.1.xsd' 'xsd/common/*' -d "$UBL"
  }
  [ -f "$XSLT" ] && [ -f "$XSLT_CEN" ] && [ -f "$XSLT_PEPPOL" ] || {
    [ -f "$TOOLS/peppol-rules.jar" ] || fetch "$MAVEN/com/helger/phive/rules/phive-rules-peppol/$PHIVE_VERSION/phive-rules-peppol-$PHIVE_VERSION.jar" "$TOOLS/peppol-rules.jar"
    unzip -o -q "$TOOLS/peppol-rules.jar" "$SCH_DIR/PEPPOLBIS-T111.xslt" -d "$TOOLS/t111"
    unzip -o -q "$TOOLS/peppol-rules.jar" "$SCH_DIR/CEN-EN16931-UBL.xslt" "$SCH_DIR/PEPPOL-EN16931-UBL.xslt" -d "$TOOLS/billing"
  }
  [ -f "$TOOLS/saxon.jar" ] || fetch "$MAVEN/net/sf/saxon/Saxon-HE/12.5/Saxon-HE-12.5.jar" "$TOOLS/saxon.jar"
  [ -f "$TOOLS/xmlresolver.jar" ] || fetch "$MAVEN/org/xmlresolver/xmlresolver/5.2.2/xmlresolver-5.2.2.jar" "$TOOLS/xmlresolver.jar"
  [ -f "$TOOLS/xmlresolver-data.jar" ] || fetch "$MAVEN/org/xmlresolver/xmlresolver/5.2.2/xmlresolver-5.2.2-data.jar" "$TOOLS/xmlresolver-data.jar"
  echo "validator tools ready in $REFS"
  exit 0
fi

[ $# -gt 0 ] || { echo "usage: $0 setup | FILE.xml|DIR ..." >&2; exit 2; }
for need in "$XSD" "$XSD_INVOICE" "$XSLT" "$XSLT_CEN" "$XSLT_PEPPOL" "$TOOLS/saxon.jar"; do
  [ -f "$need" ] || { echo "missing $need: run '$0 setup' first" >&2; exit 2; }
done

files=()
for arg in "$@"; do
  if [ -d "$arg" ]; then while IFS= read -r f; do files+=("$f"); done < <(find "$arg" -name '*.xml' | sort); else files+=("$arg"); fi
done
[ ${#files[@]} -gt 0 ] || { echo "no XML files given" >&2; exit 2; }

failed=0
svrl="$(mktemp)"
trap 'rm -f "$svrl"' EXIT
for f in "${files[@]}"; do
  status=ok
  # The document type picks the schema and the rule sets.
  case "$(xmllint --xpath 'local-name(/*)' "$f" 2>/dev/null || true)" in
    Invoice) xsd="$XSD_INVOICE"; rules=("$XSLT_CEN" "$XSLT_PEPPOL"); kind=invoice ;;
    ApplicationResponse) xsd="$XSD"; rules=("$XSLT"); kind=response ;;
    *) echo "    neither an Invoice nor an ApplicationResponse"; echo "FAIL  $f"; failed=1; continue ;;
  esac
  if ! out=$(xmllint --noout --schema "$xsd" "$f" 2>&1); then status=FAIL; echo "$out" | sed 's/^/    xsd: /'; fi
  for xslt in "${rules[@]}"; do
    java -cp "$CP" net.sf.saxon.Transform -s:"$f" -xsl:"$xslt" -o:"$svrl" 2>/dev/null || { status=FAIL; echo "    schematron: could not run $(basename "$xslt")"; continue; }
    # svrl:failed-assert carries flag="fatal|error|warning" and the rule text
    while IFS= read -r line; do
      flag=$(sed -n 's/.*flag="\([a-z]*\)".*/\1/p' <<<"$line")
      text=$(sed -n 's/.*<svrl:text>\(.*\)<\/svrl:text>.*/\1/p' <<<"$line")
      echo "    schematron ${flag:-error}: $text"
      [ "$flag" = warning ] || status=FAIL
    done < <(grep -o '<svrl:failed-assert[^>]*>.*\?</svrl:text>' <(tr '\n' ' ' <"$svrl" | sed 's/<svrl:failed-assert/\n<svrl:failed-assert/g') || true)
  done
  echo "$status  ($kind) $f"
  [ "$status" = ok ] || failed=1
done
exit $failed
