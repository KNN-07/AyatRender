// Local C test double. No SDK, sockets or network discovery.
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    const char *name, *groups;
    bool clock_video, clock_audio;
} Settings;

typedef struct {
    int width, height;
    uint32_t fourcc;
    int rate_n, rate_d;
    float aspect;
    int format;
    int64_t timecode;
    const uint8_t *pixels;
    int stride;
    const char *metadata;
    int64_t timestamp;
} Frame;

#define CHECK(expr) do { if (!(expr)) { fprintf(stderr, "failed: %s\n", #expr); exit(23); } } while (0)

static int source;
static const char *stored_name;

bool NDIlib_initialize(void) {
    fputs("init ", stderr);
    return getenv("MOCK_INIT_FAIL") == NULL;
}

void *NDIlib_send_create(const Settings *s) {
    fputs("create ", stderr);
    CHECK(s && s->name && !s->groups && s->clock_video && !s->clock_audio);
    if (strcmp(s->name, "fail") == 0) return NULL;
    stored_name = s->name;
    return &source;
}

#ifndef OMIT_SEND
void NDIlib_send_send_video_v2(void *handle, const Frame *f) {
    CHECK(handle == &source && f && f->pixels);
    CHECK(!strcmp(stored_name, "Ayat ✶"));
    CHECK(f->width == 320 && f->height == 256 && f->stride == 1280);
    CHECK(f->fourcc == 0x41424752 && f->format == 1 && f->aspect == 1.25f);
    CHECK(f->rate_n == 30 && f->rate_d == 1 && f->timecode == INT64_MAX);
    CHECK(f->metadata == NULL && f->timestamp == 0);
    CHECK(f->pixels[0] == 251 && f->pixels[1] == 121 && f->pixels[2] == 4 && f->pixels[3] == 63);
    CHECK(f->pixels[f->stride] == 55 && f->pixels[f->height * f->stride - 1] == 42);
    fputs("video ", stderr);
}
#endif

void NDIlib_send_destroy(void *handle) {
    CHECK(handle == &source);
    fputs("close ", stderr);
}

void NDIlib_destroy(void) {
    fputs("destroy ", stderr);
}
