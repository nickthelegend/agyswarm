// Ask Launch Services to open the file in Terminal, without Apple Events or
// building a shell command from a potentially space-containing bundle path.
#import <Foundation/Foundation.h>
#include <unistd.h>

int main(void) {
    @autoreleasepool {
        NSString *script = [[NSBundle mainBundle] pathForResource:@"AgySwarm" ofType:@"command"];
        if (!script || ![[NSFileManager defaultManager] isExecutableFileAtPath:script]) {
            NSLog(@"AgySwarm.command is missing. Reinstall the complete app from the disk image.");
            return 1;
        }
        execl("/usr/bin/open", "open", "-b", "com.apple.Terminal", [script fileSystemRepresentation], NULL);
        perror("Cannot open Terminal");
        return 1;
    }
}
