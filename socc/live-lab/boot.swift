import Darwin
import Foundation
import Virtualization

guard [3, 6].contains(CommandLine.arguments.count) else {
    FileHandle.standardError.write(Data("Usage: boot KERNEL INITRAMFS [IMAGE UUID INITIALIZE]\n".utf8))
    exit(2)
}

func connectUnixDatagramPair(localPath: String, peerPath: String) throws -> FileHandle {
    unlink(localPath)
    let fd = socket(AF_UNIX, SOCK_DGRAM, 0)
    guard fd >= 0 else {
        throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
    }
    var sndBuf: Int32 = 262_144
    var rcvBuf: Int32 = 262_144
    _ = setsockopt(fd, SOL_SOCKET, SO_SNDBUF, &sndBuf, socklen_t(MemoryLayout<Int32>.size))
    _ = setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &rcvBuf, socklen_t(MemoryLayout<Int32>.size))

    func makeAddr(_ path: String) throws -> sockaddr_un {
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8CString)
        guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else {
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(ENAMETOOLONG))
        }
        withUnsafeMutableBytes(of: &addr.sun_path) { raw in
            for i in 0..<bytes.count {
                raw[i] = UInt8(bitPattern: bytes[i])
            }
        }
        return addr
    }

    var localAddr = try makeAddr(localPath)
    let bindRes = withUnsafePointer(to: &localAddr) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
            bind(fd, sa, socklen_t(MemoryLayout<sockaddr_un>.size))
        }
    }
    guard bindRes == 0 else {
        let code = Int(errno)
        close(fd)
        throw NSError(domain: NSPOSIXErrorDomain, code: code)
    }
    _ = chmod(localPath, 0o600)

    var peerAddr = try makeAddr(peerPath)
    var connected = false
    for _ in 0..<250 {
        let res = withUnsafePointer(to: &peerAddr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                Darwin.connect(fd, sa, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        if res == 0 {
            connected = true
            break
        }
        usleep(20_000)
    }
    guard connected else {
        let code = Int(errno)
        close(fd)
        throw NSError(domain: NSPOSIXErrorDomain, code: code)
    }
    return FileHandle(fileDescriptor: fd, closeOnDealloc: true)
}

let env = ProcessInfo.processInfo.environment
let cpus = Int(env["SOCC_VM_CPUS"] ?? "") ?? 2
let memMiB = UInt64(env["SOCC_VM_MEM_MIB"] ?? "") ?? 768
guard (1...4).contains(cpus), (192...2048).contains(memMiB) else {
    exit(2)
}

let config = VZVirtualMachineConfiguration()
config.cpuCount = cpus
config.memorySize = memMiB * 1024 * 1024
let boot = VZLinuxBootLoader(kernelURL: URL(fileURLWithPath: CommandLine.arguments[1]))
boot.initialRamdiskURL = URL(fileURLWithPath: CommandLine.arguments[2])
boot.commandLine = "console=hvc0 quiet panic=-1 rdinit=/init"

if CommandLine.arguments.count == 6 {
    let arguments = CommandLine.arguments
    guard UUID(uuidString: arguments[4]) != nil, ["0", "1"].contains(arguments[5]) else {
        exit(2)
    }
    let disk = try VZDiskImageStorageDeviceAttachment(
        url: URL(fileURLWithPath: arguments[3]),
        readOnly: false,
        cachingMode: .automatic,
        synchronizationMode: .fsync
    )
    config.storageDevices = [VZVirtioBlockDeviceConfiguration(attachment: disk)]
    boot.commandLine += " socc.volume=\(arguments[4]) socc.initialize=\(arguments[5])"
}

if let role = env["SOCC_VM_ROLE"], ["office-infra", "employee-vm"].contains(role) {
    boot.commandLine += " socc.role=\(role)"
}

if let localSock = env["SOCC_VM_SOCK_LOCAL"], let peerSock = env["SOCC_VM_SOCK_PEER"] {
    let macStr = env["SOCC_VM_MAC"] ?? "52:54:00:22:17:01"
    guard let mac = VZMACAddress(string: macStr) else {
        FileHandle.standardError.write(Data("Invalid MAC address\n".utf8))
        exit(2)
    }
    let handle = try connectUnixDatagramPair(localPath: localSock, peerPath: peerSock)
    let netDev = VZVirtioNetworkDeviceConfiguration()
    netDev.macAddress = mac
    netDev.attachment = VZFileHandleNetworkDeviceAttachment(fileHandle: handle)
    config.networkDevices = [netDev]
    boot.commandLine += " socc.peerlink=1"
}

config.bootLoader = boot
let serial = VZVirtioConsoleDeviceSerialPortConfiguration()
serial.attachment = VZFileHandleSerialPortAttachment(
    fileHandleForReading: .standardInput,
    fileHandleForWriting: .standardOutput
)
config.serialPorts = [serial]
config.entropyDevices = [VZVirtioEntropyDeviceConfiguration()]
try config.validate()
let vm = VZVirtualMachine(configuration: config)
vm.start { result in
    if case let .failure(error) = result {
        FileHandle.standardError.write(Data("\(error)\n".utf8))
        exit(1)
    }
}
let runner = getppid()
_ = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
    if getppid() != runner { exit(0) }
}
RunLoop.main.run()
