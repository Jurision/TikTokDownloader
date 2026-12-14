param([Parameter(Mandatory)][string]$File,[Parameter(Mandatory)][double]$Seconds)
$ErrorActionPreference="Stop"
$p=(Get-Item -LiteralPath $File).FullName
if ($Seconds -le 0) {throw "Need a positive player duration"}
$meta=(& ffprobe -v error -show_entries stream=codec_type,duration,width,height,codec_name:format=duration,size -of json $p | ConvertFrom-Json)
if($LASTEXITCODE -ne 0){throw "Cannot read local file"}
$meta.streams | Select-Object codec_type,codec_name,duration,width,height
foreach($kind in 'video','audio'){
    $track=$meta.streams | Where-Object codec_type -eq $kind | Select-Object -First 1
    if(!$track -or !($track.duration) -or [math]::Abs([double]$track.duration-$Seconds) -gt 1){throw "Missing or inconsistent $kind duration. Check manually."}
}
& ffmpeg -nostdin -v error -xerror -threads 2 -i $p -map 0:v:0 -map 0:a:0 -f null -
if($LASTEXITCODE -ne 0){throw "Decode failed"}
"Audio and video decoded to end. Compare actual content with the requested work."
