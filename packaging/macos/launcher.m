// Start the bundled server directly. Exiting the launcher lets the next
// Finder activation ask the running server to reopen its own dashboard.
#import <Foundation/Foundation.h>

int main(void) {
    @autoreleasepool {
        NSURL *script = [[NSBundle mainBundle] URLForResource:@"AgySwarm" withExtension:@"command"];
        if (!script || ![[NSFileManager defaultManager] isExecutableFileAtPath:script.path]) {
            NSLog(@"AgySwarm.command is missing. Reinstall the complete app from the disk image.");
            return 1;
        }
        NSMutableArray<NSString *> *args = [NSMutableArray arrayWithObject:@"--desktop"];
        NSArray<NSString *> *argv = [[NSProcessInfo processInfo] arguments];
        for (NSUInteger i = 1; i < argv.count; i++) {
            if (![argv[i] hasPrefix:@"-psn_"]) [args addObject:argv[i]];
        }
        NSTask *server = [[NSTask alloc] init];
        server.executableURL = script;
        server.arguments = args;
        server.standardInput = server.standardOutput = server.standardError = [NSFileHandle fileHandleWithNullDevice];
        NSError *error = nil;
        if (![server launchAndReturnError:&error]) {
            NSLog(@"Cannot start AgySwarm: %@", error.localizedDescription);
            return 1;
        }
        return 0;
    }
}
