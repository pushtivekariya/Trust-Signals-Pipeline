#!/usr/bin/env bash
#
# Loads all fixture data files into the running API and displays
# the aggregated signals and risk scores for each account.
#
# Usage: bash scripts/run-fixtures.sh
#
# Prerequisites: The server must be running on localhost:8080

set -e

BASE_URL="${BASE_URL:-http://localhost:8080}"
API_KEY="${INGEST_API_KEY:-sk_test_assignment_only_not_real}"

# Resolve script directory for relative paths
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "============================================"
echo "  Trust Signals Pipeline - Fixture Runner"
echo "============================================"
echo ""
echo "Server: $BASE_URL"
echo ""

# Check if server is running
if ! curl -s "$BASE_URL/health" > /dev/null 2>&1; then
  echo "ERROR: Server is not running at $BASE_URL"
  echo "Start it with: npm start"
  exit 1
fi

echo "Server is healthy."
echo ""

# Function to load a fixture file
load_fixture() {
  local file=$1
  local label=$2

  echo "--- Loading: $label ($file) ---"

  # Read JSONL file line by line and collect into a JSON array
  local events="["
  local first=true
  while IFS= read -r line; do
    if [ -n "$line" ]; then
      if [ "$first" = true ]; then
        first=false
      else
        events="$events,"
      fi
      events="$events$line"
    fi
  done < "$file"
  events="$events]"

  local payload="{\"events\":$events}"

  local response
  response=$(curl -s -X POST "$BASE_URL/v1/events" \
    -H "Content-Type: application/json" \
    -H "X-API-Key: $API_KEY" \
    -d "$payload")

  echo "  Response: $response"
  echo ""
}

# Load all fixture files
load_fixture "$PROJECT_DIR/data/events-normal.jsonl" "Normal traffic"
load_fixture "$PROJECT_DIR/data/events-sharing.jsonl" "Sharing pattern"
load_fixture "$PROJECT_DIR/data/events-ambiguous.jsonl" "Ambiguous cases"
load_fixture "$PROJECT_DIR/data/events-chaos.jsonl" "Chaos (duplicates + out-of-order)"

echo ""
echo "============================================"
echo "  Signals & Risk Scores"
echo "============================================"
echo ""

# Query signals and risk for each known account
ACCOUNTS="user_alice user_bob user_shared user_traveler user_vpn user_family user_chaos"

for account in $ACCOUNTS; do
  echo "--- Account: $account ---"

  signals=$(curl -s "$BASE_URL/v1/accounts/$account/signals" \
    -H "X-API-Key: $API_KEY")
  echo "  Signals: $signals"

  risk=$(curl -s "$BASE_URL/v1/accounts/$account/risk" \
    -H "X-API-Key: $API_KEY")
  echo "  Risk:    $risk"
  echo ""
done

echo "============================================"
echo "  Challenge Flow Demo"
echo "============================================"
echo ""

# Create a challenge for the shared account
echo "--- Creating challenge for user_shared ---"
challenge_response=$(curl -s -X POST "$BASE_URL/v1/challenge" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $API_KEY" \
  -d '{"account_id":"user_shared","session_id":"sess_s1","email":"test@example.com"}')
echo "  Challenge: $challenge_response"

# Extract challenge_id and code from response
challenge_id=$(echo "$challenge_response" | grep -o '"challenge_id":"[^"]*"' | cut -d'"' -f4)
otp_code=$(echo "$challenge_response" | grep -o '"code":"[^"]*"' | cut -d'"' -f4)

echo ""

# Try a wrong code first
echo "--- Verifying with wrong code ---"
wrong_response=$(curl -s -X POST "$BASE_URL/v1/challenge/verify" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $API_KEY" \
  -d "{\"challenge_id\":\"$challenge_id\",\"code\":\"000000\"}")
echo "  Result: $wrong_response"
echo ""

# Now verify with correct code
echo "--- Verifying with correct code ---"
verify_response=$(curl -s -X POST "$BASE_URL/v1/challenge/verify" \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $API_KEY" \
  -d "{\"challenge_id\":\"$challenge_id\",\"code\":\"$otp_code\"}")
echo "  Result: $verify_response"
echo ""

echo "============================================"
echo "  Done!"
echo "============================================"
