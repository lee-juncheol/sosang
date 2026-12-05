// C interface of crates/lumix-mobile. Every call blocks for seconds: never call on the main
// thread (ImageCaptureCore answers there). Each returns a text the caller frees with
// lumix_free; it starts with "OK\n" or "ERR\n".
#pragma once
#include <stddef.h>
#include <stdint.h>

char *lumix_list(void);
char *lumix_register_cube(const uint8_t *cube, size_t cube_len, uint32_t slot, const char *name, const char *backup_dir);
char *lumix_restore(const char *backup_file, const char *backup_dir);
void lumix_free(char *s);
