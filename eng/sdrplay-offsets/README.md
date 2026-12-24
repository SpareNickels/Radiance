# SDRplay struct offsets

`src/Radiance.Server/Native/SdrPlayBindings.cs` writes SDRplay API settings by byte offset into the API's parameter structs. The
offsets are **measured** with this probe against the installed API headers, not counted by hand.

Re-run it whenever the SDRplay API is upgraded (open a Visual Studio x64 developer prompt):

```powershell
cl /nologo /EHsc /I"C:\Program Files\SDRplay\API\inc" probe.cpp
probe.exe
```

Compare the output with `SdrPlayParamOffsets` and fix any difference. The values in the file were taken from API 3.15.
