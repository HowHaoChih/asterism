// Compiles the real notification bridge against a fake notification center, so the permission
// paths run without an .app identity and without touching the permissions of this Mac.
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

@interface FakeBundle : NSObject
@property(class, readonly) FakeBundle *mainBundle;
@property(readonly) NSString *bundleIdentifier;
@property(readonly) NSURL *bundleURL;
@end

@implementation FakeBundle
+ (FakeBundle *)mainBundle { return [FakeBundle new]; }
- (NSString *)bundleIdentifier { return @"dev.asterism.test"; }
- (NSURL *)bundleURL { return [NSURL fileURLWithPath:@"/Synthetic.app"]; }
@end

@interface FakeSettings : NSObject
@property UNAuthorizationStatus authorizationStatus;
@end

@implementation FakeSettings
@end

typedef void (^FakeAnswer)(BOOL granted, NSError *error);

static UNAuthorizationStatus current;
static int prompts;
static int scheduled;
static FakeAnswer answer;

@interface FakeCenter : NSObject
@property(class, readonly) FakeCenter *currentNotificationCenter;
@property id delegate;
@end

@implementation FakeCenter
+ (FakeCenter *)currentNotificationCenter {
    static FakeCenter *center;
    if (!center) center = [FakeCenter new];
    return center;
}
- (void)getNotificationSettingsWithCompletionHandler:(void (^)(FakeSettings *))handler {
    FakeSettings *settings = [FakeSettings new];
    settings.authorizationStatus = current;
    handler(settings);
}
- (void)requestAuthorizationWithOptions:(UNAuthorizationOptions)options
                      completionHandler:(FakeAnswer)handler {
    prompts++;
    answer = [handler copy];
}
- (void)addNotificationRequest:(UNNotificationRequest *)request
         withCompletionHandler:(void (^)(NSError *))handler {
    scheduled++;
    handler(nil);
}
@end

#define NSBundle FakeBundle
#define UNNotificationSettings FakeSettings
#define UNUserNotificationCenter FakeCenter
#include "../src/macos_notifications.m"

static int failures;
static const int WAITING = -1;

static void record(void *context, int status) { *(int *)context = status; }

static void settle(void) {
    for (int i = 0; i < 5; i++) {
        [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
}

static void expect(const char *what, int actual, int expected) {
    if (actual == expected) return;
    failures++;
    fprintf(stderr, "%s: expected %d, got %d\n", what, expected, actual);
}

static void click(int *result) {
    *result = WAITING;
    asterism_macos_request_notification_permission(result, record);
    settle();
}

static int check(void) {
    static int result;
    result = WAITING;
    asterism_macos_schedule_notification(NULL, NULL, &result, record);
    settle();
    return result;
}

int main(void) {
    @autoreleasepool {
        static int first, second;
        NSError *refused = [NSError errorWithDomain:UNErrorDomain
                                              code:UNErrorCodeNotificationsNotAllowed
                                          userInfo:nil];

        // An earlier refusal is reported on every click and never prompts.
        current = UNAuthorizationStatusDenied;
        click(&first);
        expect("click after a refusal", first, 2);
        click(&first);
        expect("second click after a refusal", first, 2);
        expect("check after a refusal", check(), 2);

        // Turned on in System Settings: the next click reads the new state.
        current = UNAuthorizationStatusAuthorized;
        click(&first);
        expect("click once allowed", first, 4);
        expect("check once allowed", check(), 4);
        expect("prompts for a decided permission", prompts, 0);

        // The first click prompts. A click while the prompt is open neither prompts again
        // nor claims that notifications are unavailable.
        current = UNAuthorizationStatusNotDetermined;
        expect("check before a decision", check(), 1);
        click(&first);
        expect("result while the prompt is open", first, WAITING);
        click(&second);
        expect("click while the prompt is open", second, 6);
        expect("prompts while one is open", prompts, 1);

        // macOS reports a refusal in the prompt as an error.
        current = UNAuthorizationStatusDenied;
        if (answer) answer(NO, refused);
        settle();
        expect("refusal in the prompt", first, 5);

        current = UNAuthorizationStatusNotDetermined;
        click(&first);
        current = UNAuthorizationStatusAuthorized;
        if (answer) answer(YES, nil);
        settle();
        expect("approval in the prompt", first, 5);

        // macOS refused to ask at all, so the permission is still undecided.
        current = UNAuthorizationStatusNotDetermined;
        click(&first);
        if (answer) answer(NO, refused);
        settle();
        expect("prompt that could not open", first, 3);
        expect("prompts in total", prompts, 3);
        expect("notifications sent by permission checks", scheduled, 0);
    }
    return failures ? 1 : 0;
}
