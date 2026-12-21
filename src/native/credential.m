// Only a private pipe to the parent main process. Never use argv, stdout or a web view for a key.
#import <AppKit/AppKit.h>
#import <sys/stat.h>
#import <unistd.h>

int main(void) {
 @autoreleasepool {
    struct stat info;
    if (fstat(3, &info) || (!S_ISFIFO(info.st_mode) && !S_ISSOCK(info.st_mode))) return 2;
    NSApplication *app = [NSApplication sharedApplication];
    [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
    NSMenu *menu = [NSMenu new];
    NSMenuItem *edit = [NSMenuItem new];
    [menu addItem:edit];
    edit.submenu = [[NSMenu alloc] initWithTitle:@"編集"];
    [edit.submenu addItemWithTitle:@"貼り付け" action:@selector(paste:) keyEquivalent:@"v"];
    [edit.submenu addItemWithTitle:@"すべて選択" action:@selector(selectAll:) keyEquivalent:@"a"];
    app.mainMenu=menu;
    NSAlert *alert = [NSAlert new];
    alert.messageText = @"VIDEO STUDIO · OpenAI API";
    alert.informativeText = @"必要な権限だけを持つプロジェクトキーを入力してください。Macのキーチェーンで保護し、編集データや会話には保存しません。";
    NSSecureTextField *field = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(0, 0, 360, 26)];
    field.placeholderString=@"プロジェクトキー";
    alert.accessoryView=field;
    [alert addButtonWithTitle:@"登録"];
    [alert addButtonWithTitle:@"キャンセル"];
    alert.window.initialFirstResponder=field;
    alert.window.sharingType=NSWindowSharingNone;
    [app activate];
    if ([alert runModal] == NSAlertFirstButtonReturn) {
      NSData *data=[field.stringValue dataUsingEncoding:NSUTF8StringEncoding];
      field.stringValue=@"";
      if (!data.length || data.length>512 || write(3,data.bytes,data.length)!=(ssize_t)data.length) return 1;
    }
    close(3);
    return 0;
 }
}
