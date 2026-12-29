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
// While holding, each settings read keeps the status it saw until deliver() returns it.
static BOOL holding;
static BOOL centerMissing;
static BOOL settingsMissing;
static NSMutableArray<dispatch_block_t> *reads;

@interface FakeCenter : NSObject
@property(class, readonly) FakeCenter *currentNotificationCenter;
@property id delegate;
@end

@implementation FakeCenter
+ (FakeCenter *)currentNotificationCenter {
    if (centerMissing) return nil;
    static FakeCenter *center;
    if (!center) center = [FakeCenter new];
    return center;
}
- (void)getNotificationSettingsWithCompletionHandler:(void (^)(FakeSettings *))handler {
    FakeSettings *settings = [FakeSettings new];
    settings.authorizationStatus = current;
    if (settingsMissing) settings = nil;
    if (holding) {
        [reads addObject:^{ handler(settings); }];
    } else {
        handler(settings);
    }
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

// The check after a dialog closes.
static void recheck(int *result) {
    *result = WAITING;
    asterism_macos_recheck_notification_permission(result, record);
    settle();
}

static void deliver(NSUInteger index) {
    if (index >= reads.count) {
        failures++;
        fprintf(stderr, "no held settings read at %lu\n", (unsigned long)index);
        return;
    }
    dispatch_block_t read = reads[index];
    [reads removeObjectAtIndex:index];
    read();
    settle();
}

static void reply(BOOL granted, NSError *error, UNAuthorizationStatus status) {
    current = status;
    FakeAnswer handler = answer;
    answer = nil;
    if (handler) handler(granted, error);
    settle();
}

static void hold(UNAuthorizationStatus status) {
    current = status;
    holding = YES;
    reads = [NSMutableArray new];
    prompts = 0;
}

static void test_overlapping_clicks(NSError *refused) {
    static int first, second, third;

    // The second click read "undecided" while the prompt was open, but hears back only after
    // the refusal is complete. It must read again instead of prompting.
    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    deliver(0);
    click(&second);
    reply(NO, refused, UNAuthorizationStatusDenied);
    deliver(1);
    expect("overlap: refusal in the prompt", first, 5);
    deliver(0);
    expect("late read after a refusal: prompts", prompts, 1);
    if (reads.count) deliver(0);
    expect("late read after a refusal", second, 2);
    click(&third);
    if (reads.count) deliver(0);
    expect("next click after a refusal", third, 2);

    // The same late answer, but before the refusal was read back.
    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    deliver(0);
    click(&second);
    reply(NO, refused, UNAuthorizationStatusDenied);
    deliver(0);
    while (reads.count) deliver(0);
    expect("late read right after the answer", second, 2);
    expect("late read right after the answer: first click", first, 5);
    expect("late read right after the answer: prompts", prompts, 1);

    // The same after an approval, which needs no read back.
    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    deliver(0);
    click(&second);
    reply(YES, nil, UNAuthorizationStatusAuthorized);
    while (reads.count) deliver(0);
    expect("late read after an approval", second, 4);
    expect("late read after an approval: prompts", prompts, 1);

    // macOS could not ask. The late click may not ask either, but a new one may.
    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    deliver(0);
    click(&second);
    reply(NO, refused, UNAuthorizationStatusNotDetermined);
    deliver(1);
    while (reads.count) deliver(0);
    expect("late read after a failed prompt", second, 3);
    expect("late read after a failed prompt: first click", first, 7);
    expect("late read after a failed prompt: prompts", prompts, 1);
    click(&third);
    while (reads.count) deliver(0);
    expect("next click after a failed prompt: prompts", prompts, 2);
    reply(NO, refused, UNAuthorizationStatusDenied);
    while (reads.count) deliver(0);
    expect("next click after a failed prompt", third, 5);

    // Two quick clicks lead to one prompt, and only the newer one answers.
    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    click(&second);
    deliver(0);
    expect("older of two quick clicks", first, 7);
    expect("older of two quick clicks: prompts", prompts, 0);
    deliver(0);
    expect("two quick clicks: prompts", prompts, 1);
    reply(YES, nil, UNAuthorizationStatusAuthorized);
    expect("newer of two quick clicks", second, 5);

    // Reads that come back in reverse order do not show the older permission.
    hold(UNAuthorizationStatusDenied);
    click(&first);
    current = UNAuthorizationStatusAuthorized;
    click(&second);
    deliver(1);
    expect("newer read that arrives first", second, 4);
    deliver(0);
    expect("older read that arrives last", first, 7);
    expect("decided permission: prompts", prompts, 0);
    holding = NO;
}

// The prompt failed or was refused, and the read that finds out which returns only after a newer
// click has its answer.
static void test_late_prompt_results(NSError *refused) {
    static int first, second;

    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    deliver(0);
    reply(NO, refused, UNAuthorizationStatusNotDetermined);
    click(&second);
    deliver(1);
    expect("retry after a failed prompt: prompts", prompts, 2);
    reply(YES, nil, UNAuthorizationStatusAuthorized);
    expect("retry after a failed prompt", second, 5);
    deliver(0);
    expect("old failure after a retry was approved", first, 7);

    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    deliver(0);
    reply(NO, refused, UNAuthorizationStatusNotDetermined);
    current = UNAuthorizationStatusDenied;
    click(&second);
    deliver(1);
    expect("newer click after a failed prompt", second, 2);
    deliver(0);
    expect("old failure after a newer answer", first, 7);

    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    deliver(0);
    reply(NO, refused, UNAuthorizationStatusDenied);
    click(&second);
    deliver(1);
    expect("newer click after a refusal", second, 2);
    deliver(0);
    expect("old refusal after a newer answer", first, 7);

    // A click that was only told to answer the prompt does not know that the prompt failed.
    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    deliver(0);
    click(&second);
    deliver(0);
    expect("click while the prompt is open", second, 6);
    reply(NO, refused, UNAuthorizationStatusNotDetermined);
    deliver(0);
    expect("failure after a click during the prompt", first, 3);
    holding = NO;
}

static void test_recheck_after_a_dialog(NSError *refused) {
    static int first, checked;

    hold(UNAuthorizationStatusAuthorized);
    recheck(&checked);
    current = UNAuthorizationStatusDenied;
    click(&first);
    deliver(1);
    expect("click during a recheck", first, 2);
    deliver(0);
    expect("recheck that returns after a newer click", checked, 7);

    hold(UNAuthorizationStatusDenied);
    click(&first);
    recheck(&checked);
    while (reads.count) deliver(0);
    expect("click that was waiting before a recheck", first, 2);
    expect("recheck behind a waiting click", checked, 7);

    // The prompt closes while the recheck is reading.
    hold(UNAuthorizationStatusNotDetermined);
    click(&first);
    deliver(0);
    recheck(&checked);
    reply(NO, refused, UNAuthorizationStatusDenied);
    while (reads.count) deliver(0);
    expect("refusal during a recheck", first, 5);
    expect("recheck during a refusal", checked, 2);
    expect("recheck during a refusal: prompts", prompts, 1);

    hold(UNAuthorizationStatusNotDetermined);
    recheck(&checked);
    while (reads.count) deliver(0);
    expect("undecided recheck", checked, 3);
    expect("undecided recheck: prompts", prompts, 0);
    holding = NO;
}

// Neither a click nor a recheck may prompt, or read again, when the permission cannot be read.
static void test_unreadable_permission(void) {
    static int result;

    hold(UNAuthorizationStatusNotDetermined);
    settingsMissing = YES;
    click(&result);
    deliver(0);
    expect("click without settings", result, 3);
    recheck(&result);
    deliver(0);
    expect("recheck without settings", result, 3);
    settingsMissing = NO;

    centerMissing = YES;
    click(&result);
    expect("click without a notification center", result, 3);
    recheck(&result);
    expect("recheck without a notification center", result, 3);
    centerMissing = NO;

    expect("unreadable permission: prompts", prompts, 0);
    expect("unreadable permission: further reads", (int)reads.count, 0);

    // The recheck reports an open prompt and does not open another.
    click(&result);
    deliver(0);
    expect("click once readable: prompts", prompts, 1);
    static int checked;
    recheck(&checked);
    deliver(0);
    expect("recheck while the prompt is open", checked, 6);
    expect("recheck while the prompt is open: prompts", prompts, 1);
    reply(YES, nil, UNAuthorizationStatusAuthorized);
    expect("approval after a recheck", result, 5);
    holding = NO;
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
        test_overlapping_clicks(refused);
        test_late_prompt_results(refused);
        test_recheck_after_a_dialog(refused);
        test_unreadable_permission();
        expect("notifications sent by permission checks", scheduled, 0);
    }
    return failures ? 1 : 0;
}
