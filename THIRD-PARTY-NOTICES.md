# Third-party notices

Radiance includes the following third-party software in what it ships. (This file lists what has been
added deliberately; the complete list of npm and NuGet dependencies is in each project's package and
lock files.)

## ft8_lib: FT8 / FT4 decoding

The FT8 and FT4 decoder in `radiance-ui/src/backends/ft8/wasm/` is [ft8_lib](https://github.com/kgoba/ft8_lib),
compiled to WebAssembly by `tools/ft8wasm` (the pinned commit is in `tools/ft8wasm/build.ps1`).
`tools/ft8wasm/src/ft8x.c` is adapted from the demo code in ft8_lib and from the ft8js wrapper
(also MIT). ft8_lib is distributed under the MIT License:

    MIT License
    
    Copyright (c) 2018 Kārlis Goba
    
    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:
    
    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.
    
    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## EiBi: shortwave broadcast schedule

The "On air" module and the station names in Peaks use [EiBi](http://www.eibispace.de/), Eike Bierwirth's shortwave
schedule database. Its README says the lists are free of cost and anyone may download, use, copy or distribute them,
including within third-party software. Radiance.Server fetches the current season's CSV once a day
(`Radiance.Server/Services/EibiService.cs`); a copy is kept in `radiance-ui/public/catalog/eibi.csv` as the fallback.
The language, country and target-area names and the transmitter site coordinates in `eibi-codes.json` are taken from
the same README by `radiance-ui/scripts/build-eibi-codes.mjs`.
