//! What this process has used so far, as Windows counts it.

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::FILETIME,
    System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX},
    System::Threading::{GetCurrentProcess, GetProcessTimes},
};

#[cfg(windows)]
pub fn cpu_seconds() -> f64 {
    let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let (mut made, mut gone, mut kernel, mut user) = (zero, zero, zero, zero);
    // SAFETY: the handle is this process's own, and the four times are ours to write
    unsafe { GetProcessTimes(GetCurrentProcess(), &mut made, &mut gone, &mut kernel, &mut user) };
    let secs = |f: FILETIME| ((u64::from(f.dwHighDateTime) << 32) | u64::from(f.dwLowDateTime)) as f64 / 1e7;
    secs(kernel) + secs(user)
}

#[cfg(windows)]
pub fn private_mb() -> f64 {
    let cb = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
    // SAFETY: all zeros is a valid value of this plain struct, and cb tells its real size
    let mut m: PROCESS_MEMORY_COUNTERS_EX = unsafe { std::mem::zeroed() };
    m.cb = cb;
    unsafe { GetProcessMemoryInfo(GetCurrentProcess(), (&raw mut m).cast::<PROCESS_MEMORY_COUNTERS>(), cb) };
    m.PrivateUsage as f64 / 1_048_576.
}

#[cfg(not(windows))]
pub fn cpu_seconds() -> f64 {
    0.
}

#[cfg(not(windows))]
pub fn private_mb() -> f64 {
    0.
}
