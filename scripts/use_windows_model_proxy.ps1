# Set process-local Node proxy variables for the DeepSeek demo on Windows.
$modelUri = [Uri]'https://api.deepseek.com'
$systemProxy = [Net.WebRequest]::GetSystemWebProxy()
if (-not $env:HTTPS_PROXY -and -not $systemProxy.IsBypassed($modelUri)) {
    $address = $systemProxy.GetProxy($modelUri)
    if ($address.Scheme -in 'http','https') { $env:HTTPS_PROXY = $address.AbsoluteUri }
}
if ($env:HTTPS_PROXY) {
    $env:NODE_USE_ENV_PROXY = '1'
    $env:NO_PROXY = (@($env:NO_PROXY, 'localhost', '127.0.0.1', '::1') | Where-Object { $_ }) -join ','
}
