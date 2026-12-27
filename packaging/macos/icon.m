// Render the mark from web/ui.tsx on the build host without a window server.
#import <AppKit/AppKit.h>

static void render(NSString *filename, NSInteger pixels) {
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc]
        initWithBitmapDataPlanes:NULL pixelsWide:pixels pixelsHigh:pixels
        bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
        colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    NSGraphicsContext *graphics = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = graphics;
    CGContextRef ctx = graphics.CGContext;
    CGContextScaleCTM(ctx, pixels / 1024.0, pixels / 1024.0);
    NSBezierPath *tile = [NSBezierPath bezierPathWithRoundedRect:NSMakeRect(100, 100, 824, 824)
                                                       xRadius:184 yRadius:184];
    NSGradient *surface = [[NSGradient alloc]
        initWithStartingColor:[NSColor colorWithWhite:0.035 alpha:1]
                  endingColor:[NSColor colorWithWhite:0.17 alpha:1]];
    [surface drawInBezierPath:tile angle:90];
    [[NSColor colorWithWhite:0.36 alpha:1] setStroke];
    tile.lineWidth = 4;
    [tile stroke];
    CGContextTranslateCTM(ctx, 152, 855);
    CGContextScaleCTM(ctx, 30, -30);
    CGContextSetLineCap(ctx, kCGLineCapRound);
    CGContextSetLineWidth(ctx, 2.6);
    CGContextSetRGBStrokeColor(ctx, .98, .98, .98, 1);
    const CGPoint lines[] = {{9.5,8.9}, {7.9,12.3}, {14.5,8.9}, {16.1,12.3},
                             {6.2,16}, {4.7,19.4}, {17.8,16}, {19.3,19.4}};
    CGContextStrokeLineSegments(ctx, lines, 8);
    CGContextSetRGBFillColor(ctx, .98, .98, .98, 1);
    CGContextFillEllipseInRect(ctx, CGRectMake(10.3,13.9,3.4,3.4));
    CGContextSetRGBFillColor(ctx, 103./255, 232./255, 249./255, 1);
    CGContextFillEllipseInRect(ctx, CGRectMake(9.7,1.8,4.6,4.6));
    [NSGraphicsContext restoreGraphicsState];
    NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    if (![png writeToFile:filename atomically:YES]) exit(1);
}

int main(int argc, char *argv[]) {
    @autoreleasepool {
        if (argc != 2) return 1;
        NSString *dir = [NSString stringWithUTF8String:argv[1]];
        for (NSNumber *size in @[@16, @32, @128, @256, @512]) {
            for (int scale = 1; scale <= 2; scale++) {
                NSString *file = [NSString stringWithFormat:@"icon_%@x%@%@.png", size, size,
                                  scale == 1 ? @"" : @"@2x"];
                render([dir stringByAppendingPathComponent:file], size.integerValue * scale);
            }
        }
    }
    return 0;
}
