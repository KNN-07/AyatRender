// This shared library replaces the network sender in the Electron smoke test.
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

struct Video {
    int width, height;
    uint32_t format;
    int rate, denominator;
    float aspect;
    int scan;
    int64_t timecode;
    const uint8_t *rgba;
    int stride;
};
static FILE *trace;

bool NDIlib_initialize(void) {return true;}
void *NDIlib_send_create(const char **settings) {
    if (!settings || !*settings || strcmp(*settings, "AyatRender")) return NULL;
    trace = fopen(getenv("AYAT_TEST_TRACE"), "w");
    if (trace) fputc('S',trace);
    return trace;
}

void NDIlib_send_send_video_v2(void *sender,const struct Video *v) {
    if (sender!=trace || v->width!=1920 || v->height!=1080 || v->stride!=7680 ||
        v->format!=0x41424752 || v->rate!=60 || v->denominator!=1 || !v->rgba) exit(2);
    // On the transparent stage the corners must be empty, but the puppet fills the center.
    size_t center = (size_t)v->stride * (v->height/2) + v->width*2;
    fputc(v->rgba[3]==0 && v->rgba[center+3]>240 ? '+' : '!',trace);
    fflush(trace);
}
void NDIlib_send_destroy(void *sender) {
    if (sender==trace) {fputc('E',trace);fclose(trace);}
}
void NDIlib_destroy(void) {}
