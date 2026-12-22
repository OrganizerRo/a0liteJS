#define _WIN32_WINNT 0x0A00
#define NTDDI_VERSION 0x0A000006
#include <windows.h>
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#define MAX_INPUT_SIZE (1024UL * 1024UL)
#define IO_BUFFER_SIZE 4096
#define FRAME_INPUT 1
#define FRAME_RESIZE 2
#define FRAME_KILL 3
#define FRAME_OUTPUT 129

typedef HRESULT (WINAPI *CREATE_PSEUDOCONSOLE)(
    COORD, HANDLE, HANDLE, DWORD, HPCON *);
typedef HRESULT (WINAPI *RESIZE_PSEUDOCONSOLE)(HPCON, COORD);
typedef VOID (WINAPI *CLOSE_PSEUDOCONSOLE)(HPCON);

static CREATE_PSEUDOCONSOLE create_pseudoconsole;
static RESIZE_PSEUDOCONSOLE resize_pseudoconsole;
static CLOSE_PSEUDOCONSOLE close_pseudoconsole;

typedef struct OutputContext {
    HANDLE pipe;
    HANDLE output;
    DWORD error;
} OutputContext;

static BOOL write_all(HANDLE handle, const BYTE *data, DWORD size)
{
    DWORD written;

    while (size > 0) {
        if (!WriteFile(handle, data, size, &written, NULL) || written == 0) {
            return FALSE;
        }
        data += written;
        size -= written;
    }
    return TRUE;
}

static BOOL write_output(HANDLE output, const BYTE *data, DWORD size)
{
    BYTE header[5];

    header[0] = FRAME_OUTPUT;
    header[1] = (BYTE)(size & 0xff);
    header[2] = (BYTE)((size >> 8) & 0xff);
    header[3] = (BYTE)((size >> 16) & 0xff);
    header[4] = (BYTE)((size >> 24) & 0xff);
    return write_all(output, header, sizeof(header)) &&
        write_all(output, data, size);
}

static DWORD WINAPI pump_output(LPVOID parameter)
{
    OutputContext *context = (OutputContext *)parameter;
    BYTE buffer[IO_BUFFER_SIZE];
    DWORD count;

    for (;;) {
        if (!ReadFile(context->pipe, buffer, sizeof(buffer), &count, NULL)) {
            context->error = GetLastError();
            break;
        }
        if (count == 0) {
            break;
        }
        if (!write_output(context->output, buffer, count)) {
            context->error = GetLastError();
            break;
        }
    }
    return 0;
}

static DWORD read_u32(const BYTE *data)
{
    return (DWORD)data[0] |
        ((DWORD)data[1] << 8) |
        ((DWORD)data[2] << 16) |
        ((DWORD)data[3] << 24);
}

static WORD read_u16(const BYTE *data)
{
    return (WORD)((WORD)data[0] | ((WORD)data[1] << 8));
}

static void report_win32_error(const char *action, DWORD error)
{
    fprintf(stderr, "A0Lite PTY host: %s failed (Windows error %lu).\n",
        action, (unsigned long)error);
}

static void report_hresult(const char *action, HRESULT result)
{
    fprintf(stderr, "A0Lite PTY host: %s failed (HRESULT 0x%08lX).\n",
        action, (unsigned long)result);
}

static BOOL set_shell_path(WCHAR *path, DWORD capacity)
{
    DWORD length = GetEnvironmentVariableW(L"ComSpec", path, capacity);

    if (length > 0 && length < capacity) {
        return TRUE;
    }
    if (length >= capacity) {
        return FALSE;
    }

    length = GetSystemDirectoryW(path, capacity);
    if (length == 0 || length + 9 >= capacity) {
        return FALSE;
    }
    path[length++] = L'\\';
    memcpy(path + length, L"cmd.exe", 8 * sizeof(WCHAR));
    return TRUE;
}

static BOOL load_pseudoconsole_functions(void)
{
    HMODULE kernel32 = GetModuleHandleW(L"kernel32.dll");

    if (kernel32 == NULL) {
        return FALSE;
    }
    create_pseudoconsole = (CREATE_PSEUDOCONSOLE)GetProcAddress(
        kernel32, "CreatePseudoConsole");
    resize_pseudoconsole = (RESIZE_PSEUDOCONSOLE)GetProcAddress(
        kernel32, "ResizePseudoConsole");
    close_pseudoconsole = (CLOSE_PSEUDOCONSOLE)GetProcAddress(
        kernel32, "ClosePseudoConsole");
    return create_pseudoconsole != NULL &&
        resize_pseudoconsole != NULL && close_pseudoconsole != NULL;
}

static BOOL make_command_line(const WCHAR *path, WCHAR *line, DWORD capacity)
{
    size_t length = wcslen(path);
    const WCHAR suffix[] = L"\" /d /q /k";

    if (length + (sizeof(suffix) / sizeof(WCHAR)) + 1 >= capacity) {
        return FALSE;
    }
    line[0] = L'"';
    memcpy(line + 1, path, length * sizeof(WCHAR));
    memcpy(line + 1 + length, suffix, sizeof(suffix));
    return TRUE;
}

static BOOL parse_dimension(const char *text, SHORT *value)
{
    char *end;
    unsigned long parsed;

    if (text == NULL || *text == '\0') {
        return FALSE;
    }
    parsed = strtoul(text, &end, 10);
    if (*end != '\0' || parsed < 1 || parsed > 32767) {
        return FALSE;
    }
    *value = (SHORT)parsed;
    return TRUE;
}

static BOOL consume_frames(
    BYTE *buffer,
    DWORD *buffered,
    HANDLE pty_input,
    HPCON console,
    RESIZE_PSEUDOCONSOLE resize,
    HANDLE job,
    HANDLE process,
    BOOL *stop)
{
    DWORD offset = 0;

    while (offset < *buffered) {
        BYTE type = buffer[offset];
        DWORD frame_size;

        if (type == FRAME_INPUT) {
            DWORD input_size;

            if (*buffered - offset < 5) {
                break;
            }
            input_size = read_u32(buffer + offset + 1);
            if (input_size > MAX_INPUT_SIZE) {
                fprintf(stderr, "A0Lite PTY host: input frame is too large.\n");
                return FALSE;
            }
            frame_size = 5 + input_size;
            if (*buffered - offset < frame_size) {
                break;
            }
            if (input_size > 0 &&
                !write_all(pty_input, buffer + offset + 5, input_size)) {
                if (WaitForSingleObject(process, 0) == WAIT_TIMEOUT) {
                    report_win32_error("writing to the pseudoconsole",
                        GetLastError());
                    return FALSE;
                }
                *stop = TRUE;
            }
            offset += frame_size;
        } else if (type == FRAME_RESIZE) {
            COORD size;
            HRESULT result;

            if (*buffered - offset < 5) {
                break;
            }
            size.X = (SHORT)read_u16(buffer + offset + 1);
            size.Y = (SHORT)read_u16(buffer + offset + 3);
            if (size.X <= 0 || size.Y <= 0) {
                fprintf(stderr, "A0Lite PTY host: invalid terminal size.\n");
                return FALSE;
            }
            result = resize(console, size);
            if (FAILED(result)) {
                report_hresult("resizing the pseudoconsole", result);
                return FALSE;
            }
            offset += 5;
        } else if (type == FRAME_KILL) {
            if (!TerminateJobObject(job, 1)) {
                report_win32_error("terminating the shell job", GetLastError());
                return FALSE;
            }
            offset++;
            *stop = TRUE;
        } else {
            fprintf(stderr,
                "A0Lite PTY host: invalid control frame 0x%02X (%lu buffered).\n",
                (unsigned int)type, (unsigned long)(*buffered - offset));
            return FALSE;
        }
    }

    if (offset > 0) {
        *buffered -= offset;
        memmove(buffer, buffer + offset, *buffered);
    }
    return TRUE;
}

int main(int argc, char **argv)
{
    HANDLE input_read = NULL;
    HANDLE input_write = NULL;
    HANDLE output_read = NULL;
    HANDLE output_write = NULL;
    HANDLE job = NULL;
    HANDLE output_thread = NULL;
    HPCON console = NULL;
    PROCESS_INFORMATION process_info;
    STARTUPINFOEXW startup_info;
    LPPROC_THREAD_ATTRIBUTE_LIST attributes = NULL;
    BOOL attributes_initialized = FALSE;
    OutputContext output_context;
    SECURITY_ATTRIBUTES security;
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION job_limits;
    WCHAR shell_path[MAX_PATH];
    WCHAR command_line[32768];
    BYTE *input_buffer = NULL;
    DWORD input_buffer_size = MAX_INPUT_SIZE + 5;
    DWORD buffered = 0;
    SIZE_T attribute_size = 0;
    DWORD exit_code = 1;
    BOOL failed = FALSE;
    BOOL stop = FALSE;
    BOOL process_started = FALSE;
    HRESULT result;
    COORD size;

    if (argc != 3 || !parse_dimension(argv[1], &size.X) ||
        !parse_dimension(argv[2], &size.Y)) {
        fprintf(stderr, "A0Lite PTY host: invalid initial terminal size.\n");
        return 1;
    }
    ZeroMemory(&process_info, sizeof(process_info));
    ZeroMemory(&startup_info, sizeof(startup_info));
    ZeroMemory(&output_context, sizeof(output_context));
    ZeroMemory(&security, sizeof(security));
    security.nLength = sizeof(security);
    security.bInheritHandle = TRUE;

    input_buffer = (BYTE *)HeapAlloc(GetProcessHeap(), 0, input_buffer_size);
    if (input_buffer == NULL) {
        fprintf(stderr, "A0Lite PTY host: out of memory.\n");
        return 1;
    }
    if (!load_pseudoconsole_functions()) {
        fprintf(stderr, "A0Lite PTY host: Windows ConPTY APIs are unavailable.\n");
        HeapFree(GetProcessHeap(), 0, input_buffer);
        return 1;
    }

    if (!CreatePipe(&input_read, &input_write, &security, 0) ||
        !CreatePipe(&output_read, &output_write, &security, 0)) {
        report_win32_error("creating pseudoconsole pipes", GetLastError());
        failed = TRUE;
        goto cleanup;
    }
    if (!SetHandleInformation(input_write, HANDLE_FLAG_INHERIT, 0) ||
        !SetHandleInformation(output_read, HANDLE_FLAG_INHERIT, 0)) {
        report_win32_error("configuring pseudoconsole pipes", GetLastError());
        failed = TRUE;
        goto cleanup;
    }

    result = create_pseudoconsole(size, input_read, output_write, 0, &console);
    if (FAILED(result)) {
        report_hresult("creating the pseudoconsole", result);
        failed = TRUE;
        goto cleanup;
    }

    job = CreateJobObjectW(NULL, NULL);
    if (job == NULL) {
        report_win32_error("creating the shell job", GetLastError());
        failed = TRUE;
        goto cleanup;
    }
    ZeroMemory(&job_limits, sizeof(job_limits));
    job_limits.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation,
            &job_limits, sizeof(job_limits))) {
        report_win32_error("configuring the shell job", GetLastError());
        failed = TRUE;
        goto cleanup;
    }

    if (!set_shell_path(shell_path, MAX_PATH) ||
        !make_command_line(shell_path, command_line,
            sizeof(command_line) / sizeof(WCHAR))) {
        fprintf(stderr, "A0Lite PTY host: could not resolve cmd.exe path.\n");
        failed = TRUE;
        goto cleanup;
    }

    InitializeProcThreadAttributeList(NULL, 1, 0, &attribute_size);
    attributes = (LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(
        GetProcessHeap(), 0, attribute_size);
    if (attributes == NULL) {
        fprintf(stderr, "A0Lite PTY host: out of memory.\n");
        failed = TRUE;
        goto cleanup;
    }
    if (!InitializeProcThreadAttributeList(attributes, 1, 0, &attribute_size)) {
        report_win32_error("initializing process attributes", GetLastError());
        failed = TRUE;
        goto cleanup;
    }
    attributes_initialized = TRUE;
    if (!UpdateProcThreadAttribute(attributes, 0,
            PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, console, sizeof(console),
            NULL, NULL)) {
        report_win32_error("setting the pseudoconsole attribute", GetLastError());
        failed = TRUE;
        goto cleanup;
    }
    startup_info.StartupInfo.cb = sizeof(startup_info);
    startup_info.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup_info.lpAttributeList = attributes;

    if (!CreateProcessW(shell_path, command_line, NULL, NULL, FALSE,
            EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED |
            CREATE_UNICODE_ENVIRONMENT,
            NULL, NULL, &startup_info.StartupInfo, &process_info)) {
        report_win32_error("starting cmd.exe", GetLastError());
        failed = TRUE;
        goto cleanup;
    }
    process_started = TRUE;
    CloseHandle(input_read);
    input_read = NULL;
    CloseHandle(output_write);
    output_write = NULL;

    if (!AssignProcessToJobObject(job, process_info.hProcess)) {
        report_win32_error("assigning cmd.exe to its job", GetLastError());
        failed = TRUE;
        goto cleanup;
    }
    if (ResumeThread(process_info.hThread) == (DWORD)-1) {
        report_win32_error("resuming cmd.exe", GetLastError());
        failed = TRUE;
        goto cleanup;
    }
    CloseHandle(process_info.hThread);
    process_info.hThread = NULL;

    output_context.pipe = output_read;
    output_context.output = GetStdHandle(STD_OUTPUT_HANDLE);
    output_thread = CreateThread(NULL, 0, pump_output, &output_context, 0, NULL);
    if (output_thread == NULL) {
        report_win32_error("starting pseudoconsole output", GetLastError());
        failed = TRUE;
        goto cleanup;
    }

    while (!stop && WaitForSingleObject(process_info.hProcess, 0) == WAIT_TIMEOUT) {
        DWORD available = 0;
        DWORD to_read;
        DWORD read_count;
        HANDLE standard_input = GetStdHandle(STD_INPUT_HANDLE);

        if (output_thread != NULL &&
            WaitForSingleObject(output_thread, 0) == WAIT_OBJECT_0) {
            if (WaitForSingleObject(process_info.hProcess, 0) == WAIT_TIMEOUT) {
                report_win32_error("reading pseudoconsole output",
                    output_context.error);
                failed = TRUE;
                break;
            }
            break;
        }
        if (!PeekNamedPipe(standard_input, NULL, 0, NULL, &available, NULL)) {
            DWORD error = GetLastError();
            if (error != ERROR_BROKEN_PIPE) {
                report_win32_error("reading control input", error);
                failed = TRUE;
            }
            stop = TRUE;
            break;
        }
        if (available == 0) {
            Sleep(5);
            continue;
        }
        if (buffered == input_buffer_size) {
            fprintf(stderr, "A0Lite PTY host: incomplete control frame is too large.\n");
            failed = TRUE;
            break;
        }
        to_read = available;
        if (to_read > input_buffer_size - buffered) {
            to_read = input_buffer_size - buffered;
        }
        if (!ReadFile(standard_input, input_buffer + buffered, to_read,
                &read_count, NULL) || read_count == 0) {
            DWORD error = GetLastError();
            if (error != ERROR_BROKEN_PIPE) {
                report_win32_error("reading control input", error);
                failed = TRUE;
            }
            stop = TRUE;
            break;
        }
        buffered += read_count;
        if (!consume_frames(input_buffer, &buffered, input_write, console,
                resize_pseudoconsole, job, process_info.hProcess, &stop)) {
            failed = TRUE;
            break;
        }
    }

cleanup:
    if (process_started && process_info.hProcess != NULL) {
        if (WaitForSingleObject(process_info.hProcess, 0) == WAIT_TIMEOUT) {
            if (job != NULL) {
                TerminateJobObject(job, 1);
            }
            TerminateProcess(process_info.hProcess, 1);
        } else if (job != NULL) {
            TerminateJobObject(job, 1);
        }
        WaitForSingleObject(process_info.hProcess, INFINITE);
        if (!failed && !GetExitCodeProcess(process_info.hProcess, &exit_code)) {
            report_win32_error("getting the shell exit code", GetLastError());
            failed = TRUE;
        }
    }
    if (input_read != NULL) {
        CloseHandle(input_read);
    }
    if (output_write != NULL) {
        CloseHandle(output_write);
    }
    if (attributes_initialized) {
        DeleteProcThreadAttributeList(attributes);
    }
    if (attributes != NULL) {
        HeapFree(GetProcessHeap(), 0, attributes);
    }
    if (console != NULL) {
        close_pseudoconsole(console);
    }
    if (input_write != NULL) {
        CloseHandle(input_write);
    }
    if (output_thread != NULL) {
        WaitForSingleObject(output_thread, INFINITE);
        if (!failed && output_context.error != 0 &&
            output_context.error != ERROR_BROKEN_PIPE) {
            report_win32_error("pseudoconsole output", output_context.error);
            failed = TRUE;
        }
        CloseHandle(output_thread);
    }
    if (output_read != NULL) {
        CloseHandle(output_read);
    }
    if (process_info.hThread != NULL) {
        CloseHandle(process_info.hThread);
    }
    if (process_info.hProcess != NULL) {
        CloseHandle(process_info.hProcess);
    }
    if (job != NULL) {
        CloseHandle(job);
    }
    HeapFree(GetProcessHeap(), 0, input_buffer);
    return failed ? 1 : (int)exit_code;
}
