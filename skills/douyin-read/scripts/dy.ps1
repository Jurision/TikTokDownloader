[CmdletBinding()]
param(
 [Parameter(Mandatory,Position=0)][ValidateSet("comments","report","media","detail")][string]$Mode,
 [Parameter(Mandatory,Position=1)][string]$Target,
 [ValidateRange(1,2147483647)][int]$Pages=1,
 [ValidateRange(0,2147483647)][int]$Threads=0,
 [ValidateRange(1,2147483647)][int]$ReplyPages=1,
 [double]$Seconds=0
)
$ErrorActionPreference="Stop"
$py = if ($env:DY_PYTHON) { $env:DY_PYTHON } else { "python" }
if($Mode -eq "detail"){
 $data=& $py -X utf8 -B "$PSScriptRoot\detail.py" $Target
 if($LASTEXITCODE -ne 0){throw "No verified video detail"}
 $data | Select-Object -Last 1 | ConvertFrom-Json | ConvertTo-Json -Compress
 return
}
if($Mode -eq "media"){
 & "$PSScriptRoot\verify_media.ps1" -File $Target -Seconds $Seconds
 return
}
if($Mode -eq "comments"){
 $old=$env:PYTHONUTF8
 try{
  $env:PYTHONUTF8="1"
  $log=& $py -B "$PSScriptRoot\comments.py" $Target --pages $Pages --threads $Threads --reply-pages $ReplyPages 2>$null
  if($LASTEXITCODE -ne 0){throw "Comment retrieval failed. No browser fallback."}
  $line=$log | Where-Object {$_ -match '^SAMPLE '} | Select-Object -Last 1
  if($line -notmatch '^SAMPLE (.+sample\.json) \d+ \d+ \d+$'){throw "Missing report path."}
  $Target=$Matches[1]
 } finally {$env:PYTHONUTF8=$old}
}
if($Target -notmatch '\.json$' -or $Target -match '^(\\\\|//|[a-z]+://)'){throw "Expected a local report JSON."}
$rows=@(Get-Content -LiteralPath $Target -Raw -Encoding utf8 | ConvertFrom-Json | ForEach-Object {$_})
if(!$rows.Count){throw "Empty report"}
foreach($r in $rows){
 if(!$r.detail_id -or !$r.comments){throw "Unsupported report"}
 $sub=@($r.replies.psobject.Properties | ForEach-Object {$_.Value} | Where-Object {$_.cid})
 [pscustomobject]@{
  video=[string]$r.detail_id
  collected=$r.collected_at
  unique_comments=@($r.comments.cid | Sort-Object -Unique).Count
  unique_replies=@($sub | Select-Object -ExpandProperty cid | Sort-Object -Unique).Count
  missed_parents=@($r.missing_threads | Where-Object {$_}).Count
  embedded_parents=@($r.embedded_threads | Where-Object {$_}).Count
  partial_parents=if($null -ne $r.incomplete_threads){@($r.incomplete_threads | Where-Object {$_}).Count}else{$null}
  unattempted_parents=if($null -ne $r.unattempted_threads){@($r.unattempted_threads | Where-Object {$_}).Count}else{$null}
  empty_expansions=if($null -ne $r.empty_expansions){@($r.empty_expansions | Where-Object {$_}).Count}else{$null}
  full_coverage_verified=$false
  path=$Target
 } | ConvertTo-Json -Compress
}
