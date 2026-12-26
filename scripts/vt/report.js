add_completion_callback(function (tests, harness_status) {
    window.__wpt_answer = JSON.stringify([location.href, harness_status.status, harness_status.message, null,
        tests.map(function (t) { return [t.name, t.status, t.message, null]; })]);
});
