using System.Runtime.InteropServices;

namespace Radiance.Tray;

static class DarkTitle
{
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(nint hwnd, int attribute, ref int value, int size);

    /// <summary>
    /// Makes the title bar match the app's dark theme (#0b1215) instead of Windows' default white. The dark-mode switch works on
    /// Windows 10 and 11; the exact caption color is Windows 11 only and is ignored elsewhere.
    /// </summary>
    public static void Apply(nint handle)
    {
        int dark = 1, caption = 0x15120B, text = 0xDCD4C8;              // colors are 0x00BBGGRR
        if (DwmSetWindowAttribute(handle, 20, ref dark, 4) != 0) DwmSetWindowAttribute(handle, 19, ref dark, 4);
        DwmSetWindowAttribute(handle, 35, ref caption, 4);               // title bar
        DwmSetWindowAttribute(handle, 34, ref caption, 4);               // border
        DwmSetWindowAttribute(handle, 36, ref text, 4);                  // title text
    }
}
