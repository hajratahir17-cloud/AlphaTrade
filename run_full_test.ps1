# AlphaTrade - full manual end-to-end test, run before every deployment.
# Run this yourself in VS Code's integrated terminal (PowerShell):
#   cd D:\Desktop\ALPHA_TRADE
#   .\run_full_test.ps1
#
# Every step prints a clear PASS/FAIL line. Screenshot the final output
# as your "tested before deploying" record.

$ErrorActionPreference = "Continue"
$results = @()

function Check($label, $condition) {
    if ($condition) {
        Write-Host "[PASS] $label" -ForegroundColor Green
        $script:results += @{label=$label; pass=$true}
    } else {
        Write-Host "[FAIL] $label" -ForegroundColor Red
        $script:results += @{label=$label; pass=$false}
    }
}

Write-Host "`n=== 1. Backend automated test suite (pytest) ===" -ForegroundColor Cyan
Push-Location alphatrade_backend
$pytestOutput = python -m pytest test_automated_trading.py test_onchain_subscription.py test_prediction_db.py 2>&1
$pytestOutput | Write-Host
Check "Backend pytest suite (16 tests: kill switch, stop-loss, trade caps, subscription cache)" ($LASTEXITCODE -eq 0)
Pop-Location

Write-Host "`n=== 2. Backend imports cleanly (no broken references) ===" -ForegroundColor Cyan
Push-Location alphatrade_backend
python -c "import main" 2>$null
Check "Backend module imports without error" ($LASTEXITCODE -eq 0)
Pop-Location

Write-Host "`n=== 3. Backend server reachable ===" -ForegroundColor Cyan
Write-Host "NOTE: start the backend yourself first in another terminal:" -ForegroundColor Yellow
Write-Host "      cd alphatrade_backend; python main.py" -ForegroundColor Yellow
Write-Host "Waiting a moment then checking http://localhost:8000 ..."
Start-Sleep -Seconds 2
try {
    $r = Invoke-WebRequest -Uri "http://localhost:8000/" -TimeoutSec 10 -UseBasicParsing
    Check "Backend responds on :8000" ($r.StatusCode -eq 200)
} catch {
    Check "Backend responds on :8000 (is it running? see note above)" $false
}

Write-Host "`n=== 4. Key backend endpoints respond ===" -ForegroundColor Cyan
$endpoints = @(
    "/api/live-price?symbol=XAU%2FUSD",
    "/api/price-history?days=2&symbol=XAU%2FUSD",
    "/api/news?limit=5"
)
foreach ($ep in $endpoints) {
    try {
        $r = Invoke-WebRequest -Uri "http://localhost:8000$ep" -TimeoutSec 15 -UseBasicParsing
        Check "GET $ep -> 200" ($r.StatusCode -eq 200)
    } catch {
        Check "GET $ep -> 200" $false
    }
}

Write-Host "`n=== 5. Frontend server reachable ===" -ForegroundColor Cyan
Write-Host "NOTE: start the frontend yourself first in another terminal:" -ForegroundColor Yellow
Write-Host "      cd alphatrade_frontend; npm run dev" -ForegroundColor Yellow
try {
    $r = Invoke-WebRequest -Uri "http://localhost:3000" -TimeoutSec 10 -UseBasicParsing
    Check "Frontend responds on :3000" ($r.StatusCode -eq 200)
} catch {
    Check "Frontend responds on :3000 (is it running? see note above)" $false
}

Write-Host "`n=== SUMMARY ===" -ForegroundColor Cyan
$pass = ($results | Where-Object { $_.pass }).Count
$total = $results.Count
Write-Host "$pass / $total checks passed" -ForegroundColor $(if ($pass -eq $total) { "Green" } else { "Yellow" })
if ($pass -ne $total) {
    Write-Host "`nFailed checks:" -ForegroundColor Red
    $results | Where-Object { -not $_.pass } | ForEach-Object { Write-Host "  - $($_.label)" -ForegroundColor Red }
}

Write-Host "`n=== MANUAL CHECKLIST (do these by hand in the browser, tick them off) ===" -ForegroundColor Cyan
Write-Host @"
  [ ] Open http://localhost:3000, connect a wallet, land on /dashboard
  [ ] Dashboard chart loads real candles + a Next-Day signal
  [ ] Market Intelligence card shows BUY/SELL + confidence (not stuck "Loading...")
  [ ] /pricing shows 3 real plans (Basic `$19 / Pro `$49 / Premium `$99)
  [ ] /dashboard/automated: Premium-locked if not subscribed, else shows strategy picker
  [ ] Manual trade panel: a test Buy/Sell at least simulates without a console error
  [ ] No red error overlay anywhere while clicking through Dashboard/Portfolio/Trade/Automated/Market
"@
