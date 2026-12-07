export const WINDOWS_TOAST_SHORTCUT_CODE = String.raw`
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

[ComImport, Guid("00021401-0000-0000-C000-000000000046")]
class ShellLink {}

[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
interface IShellLinkW {
  void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int length, IntPtr findData, uint flags);
  void GetIDList(out IntPtr itemIdList);
  void SetIDList(IntPtr itemIdList);
  void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder name, int length);
  void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string name);
  void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder directory, int length);
  void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string directory);
  void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder arguments, int length);
  void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string arguments);
  void GetHotkey(out short hotkey);
  void SetHotkey(short hotkey);
  void GetShowCmd(out int showCommand);
  void SetShowCmd(int showCommand);
  void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder iconPath, int length, out int iconIndex);
  void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string iconPath, int iconIndex);
  void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string relativePath, uint reserved);
  void Resolve(IntPtr window, uint flags);
  void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
}

[StructLayout(LayoutKind.Sequential, Pack=4)]
struct PropertyKey {
  public Guid formatId;
  public uint propertyId;
  public PropertyKey(Guid formatId, uint propertyId) { this.formatId = formatId; this.propertyId = propertyId; }
}

[StructLayout(LayoutKind.Explicit)]
struct PropVariant {
  [FieldOffset(0)] public ushort valueType;
  [FieldOffset(8)] public IntPtr pointerValue;
  public static PropVariant FromString(string value) {
    return new PropVariant { valueType = 31, pointerValue = Marshal.StringToCoTaskMemUni(value) };
  }
  public void Clear() {
    if (pointerValue == IntPtr.Zero) return;
    Marshal.FreeCoTaskMem(pointerValue);
    pointerValue = IntPtr.Zero;
  }
}

[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
interface IPropertyStore {
  uint GetCount(out uint propertyCount);
  uint GetAt(uint propertyIndex, out PropertyKey key);
  uint GetValue(ref PropertyKey key, out PropVariant value);
  uint SetValue(ref PropertyKey key, ref PropVariant value);
  uint Commit();
}

public static class SmartWorkspaceToastShortcut {
  public static void Create(string shortcutPath, string targetPath, string appUserModelId) {
    var link = (IShellLinkW)new ShellLink();
    link.SetPath(targetPath);
    link.SetWorkingDirectory(System.IO.Path.GetDirectoryName(targetPath));
    link.SetDescription("Smart WorkSpace notification identity");
    link.SetIconLocation(targetPath, 0);

    var store = (IPropertyStore)link;
    var key = new PropertyKey(new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), 5);
    var value = PropVariant.FromString(appUserModelId);
    try {
      if (store.SetValue(ref key, ref value) != 0 || store.Commit() != 0) {
        throw new InvalidOperationException("Unable to set notification AppUserModelId");
      }
    } finally {
      value.Clear();
    }

    System.IO.Directory.CreateDirectory(System.IO.Path.GetDirectoryName(shortcutPath));
    ((IPersistFile)link).Save(shortcutPath, true);
  }
}
`;
