# Run from the project root: C:\Users\sg200\Downloads\fsds web ai implementation\fsds-website (2)\fsds-website

$path = "site\leads.html"
$content = Get-Content $path -Raw

# 1) Remove the "Preview with sample data" button from the markup
$content = $content -replace '\s*<button class="link" type="button" id="demo">Preview with sample data</button>', ''

# 2) Remove its click handler from the JS
$content = $content -replace "\s*\`$\('demo'\)\.addEventListener\('click',function\(\)\{sample=true;show\(false\);load\(\)\}\);", ''

# 3) Shorten the wrong-key error message
$old = "'That is only '+k.length+' characters. The admin key is much longer (64 characters if generated). The browser may have filled in a saved password. Clear the box and paste the key again.'"
$new = "'Wrong admin key.'"
$content = $content.Replace($old, $new)

$utf8NoBom = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText("$pwd\$path", $content, $utf8NoBom)

Write-Host "Done. Verifying..."
Write-Host "demo button still present:" ((Select-String -Path $path -Pattern "Preview with sample data") -ne $null)
Write-Host "demo click handler still present:" ((Select-String -Path $path -Pattern "'demo'.*addEventListener") -ne $null)
Write-Host "old verbose message still present:" ((Select-String -Path $path -Pattern "64 characters if generated") -ne $null)
