#Requires -Version 5.1
#
# Hardware discovery for the Qwen4 local launcher. Used by setup-qwen4.ps1
# (backend selection) and qwen4-profile.ps1 (runtime tuning).

function Get-Qwen4GpuVendor {
    param([string]$Name)
    if ($Name -match '(?i)NVIDIA') { return 'NVIDIA' }
    if ($Name -match '(?i)AMD|Radeon') { return 'AMD' }
    if ($Name -match '(?i)Intel') { return 'Intel' }
    return 'Other'
}

function Get-Qwen4RegistryVramBytes {
    param([string]$Name)
    $Best = [int64]0
    $Class = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
    try {
        foreach ($Key in @(Get-ChildItem -LiteralPath $Class -ErrorAction SilentlyContinue)) {
            if ($Key.PSChildName -notmatch '^\d{4}$') { continue }
            $Props = Get-ItemProperty -LiteralPath $Key.PSPath -ErrorAction SilentlyContinue
            if (-not $Props) { continue }
            $Desc = [string]$Props.DriverDesc
            if (-not $Desc) { continue }
            if ($Desc -ne $Name -and $Desc -notlike "*$Name*" -and $Name -notlike "*$Desc*") { continue }

            $Value = $Props.'HardwareInformation.qwMemorySize'
            if ($null -ne $Value) {
                try {
                    if ($Value -is [byte[]] -and $Value.Length -ge 8) {
                        $Bytes = [BitConverter]::ToUInt64($Value, 0)
                    } else {
                        $Bytes = [int64]$Value
                    }
                    if ($Bytes -gt $Best) { $Best = $Bytes }
                } catch { }
            }
            if ($Best -eq 0) {
                $Value2 = $Props.'HardwareInformation.MemorySize'
                if ($null -ne $Value2) {
                    try {
                        if ($Value2 -is [byte[]] -and $Value2.Length -ge 4) {
                            $Bytes2 = [BitConverter]::ToUInt32($Value2, 0)
                        } else {
                            $Bytes2 = [int64]$Value2
                        }
                        if ($Bytes2 -gt $Best) { $Best = $Bytes2 }
                    } catch { }
                }
            }
        }
    } catch { }
    return $Best
}

function Get-Qwen4Hardware {
    $GpuName = ''
    $GpuVendor = 'None'
    $VramBytes = [int64]0
    $ComputeCapability = $null
    $DriverVersion = ''
    $Source = 'none'

    $Smi = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
    if (-not $Smi) { $Smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue }
    if ($Smi) {
        try {
            $Lines = @(& $Smi.Source --query-gpu=name,memory.total,compute_cap,driver_version --format=csv,noheader,nounits 2>$null)
            $Best = $null
            foreach ($Line in $Lines) {
                $Parts = @($Line -split ',' | ForEach-Object { $_.Trim() })
                if ($Parts.Count -lt 2) { continue }
                $Mb = 0.0
                try { $Mb = [double]$Parts[1] } catch { continue }
                if ($Mb -le 0) { continue }
                $Cap = $null
                if ($Parts.Count -ge 3) {
                    try { $Cap = [double]$Parts[2] } catch { }
                }
                $Row = [pscustomobject]@{
                    Name = [string]$Parts[0]
                    VramMb = $Mb
                    Compute = $Cap
                    Driver = if ($Parts.Count -ge 4) { [string]$Parts[3] } else { '' }
                }
                if (-not $Best -or $Row.VramMb -gt $Best.VramMb) { $Best = $Row }
            }
            if ($Best) {
                $GpuName = $Best.Name
                $GpuVendor = Get-Qwen4GpuVendor -Name $GpuName
                $VramBytes = [int64]($Best.VramMb * 1MB)
                $ComputeCapability = $Best.Compute
                $DriverVersion = $Best.Driver
                $Source = 'nvidia-smi'
            }
        } catch { }
    }

    if (-not $GpuName) {
        try {
            $Controllers = @(Get-CimInstance Win32_VideoController -ErrorAction Stop |
                Where-Object {
                    $_.Name -and
                    $_.Name -notmatch '(?i)Microsoft Basic Display|Remote Desktop|Parsec|Virtual Display|MuMu|Oray'
                })
            $Best = $null
            foreach ($Controller in $Controllers) {
                $Name = [string]$Controller.Name
                $Bytes = Get-Qwen4RegistryVramBytes -Name $Name
                if ($Bytes -le 0) {
                    try { $Bytes = [int64]$Controller.AdapterRAM } catch { $Bytes = [int64]0 }
                }
                if ($Bytes -le 0) { continue }
                $Vendor = Get-Qwen4GpuVendor -Name $Name
                if ($Vendor -eq 'NVIDIA' -and $Bytes -lt 2GB) {
                    # WMI AdapterRAM is a 32-bit field; a low value is unreliable.
                    $Bytes = [int64](Get-Qwen4RegistryVramBytes -Name $Name)
                }
                $Row = [pscustomobject]@{
                    Name = $Name
                    Vendor = $Vendor
                    Bytes = $Bytes
                    Driver = [string]$Controller.DriverVersion
                }
                if (-not $Best -or $Row.Bytes -gt $Best.Bytes) { $Best = $Row }
            }
            if ($Best) {
                $GpuName = $Best.Name
                $GpuVendor = $Best.Vendor
                $VramBytes = $Best.Bytes
                $DriverVersion = $Best.Driver
                $Source = 'wmi'
            }
        } catch { }
    }

    $RamBytes = [int64]0
    try { $RamBytes = [int64](Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).TotalPhysicalMemory } catch { }

    return [pscustomobject]@{
        GpuName = $GpuName
        GpuVendor = $GpuVendor
        VramMb = [int64][math]::Round($VramBytes / 1MB)
        ComputeCapability = $ComputeCapability
        DriverVersion = $DriverVersion
        RamGb = [math]::Round($RamBytes / 1GB, 1)
        CpuThreads = [Environment]::ProcessorCount
        Source = $Source
    }
}
