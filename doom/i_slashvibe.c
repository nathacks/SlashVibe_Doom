// SlashVibe platform layer for linuxdoom-1.10, built to wasm32-wasip1.
// It replaces i_main.c, i_system.c, i_video.c, i_sound.c and i_net.c:
// JavaScript calls doom_init once, then doom_tick about 35 times a second,
// reads the 320x200 indexed frame and its palette, and posts keys.

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "doomdef.h"
#include "doomstat.h"
#include "d_event.h"
#include "d_main.h"
#include "d_net.h"
#include "g_game.h"
#include "i_sound.h"
#include "i_system.h"
#include "i_video.h"
#include "m_argv.h"
#include "m_misc.h"
#include "s_sound.h"
#include "v_video.h"

#define ZONE_MEGABYTES 16

void TryRunTics(void);
void D_Display(void);

static char *arguments[] = {"doom", NULL};
static byte palette_rgb[768];
static int frame_count;

__attribute__((export_name("doom_init"))) void doom_init(void)
{
    myargc = 1;
    myargv = arguments;

    D_DoomMain();
}

__attribute__((export_name("doom_tick"))) void doom_tick(void)
{
    I_StartFrame();
    TryRunTics();
    S_UpdateSounds(players[consoleplayer].mo);
    D_Display();
}

__attribute__((export_name("doom_key"))) void doom_key(int pressed, int key)
{
    event_t event;

    event.type = pressed ? ev_keydown : ev_keyup;
    event.data1 = key;
    event.data2 = 0;
    event.data3 = 0;
    D_PostEvent(&event);
}

// In a level, out of the menu, alive: the joystick drives the player instead of a menu.
__attribute__((export_name("doom_in_game"))) int doom_in_game(void)
{
    return gamestate == GS_LEVEL && !menuactive && players[consoleplayer].playerstate == PST_LIVE;
}

__attribute__((export_name("doom_screen"))) byte *doom_screen(void)
{
    return screens[0];
}

__attribute__((export_name("doom_palette"))) byte *doom_palette(void)
{
    return palette_rgb;
}

__attribute__((export_name("doom_frame"))) int doom_frame(void)
{
    return frame_count;
}

// System

ticcmd_t emptycmd;

// m_misc.c keeps these in its saved settings.
int mb_used = ZONE_MEGABYTES;
char *sndserver_filename = "";

void I_Init(void) {}
void I_Tactile(int on, int off, int total) {}
void I_BeginRead(void) {}
void I_EndRead(void) {}
void I_WaitVBL(int count) {}

ticcmd_t *I_BaseTiccmd(void)
{
    return &emptycmd;
}

byte *I_ZoneBase(int *size)
{
    *size = ZONE_MEGABYTES * 1024 * 1024;
    return malloc(*size);
}

byte *I_AllocLow(int length)
{
    return calloc(1, length);
}

int I_GetTime(void)
{
    struct timespec now;
    static time_t base_seconds;

    clock_gettime(CLOCK_MONOTONIC, &now);

    if (!base_seconds)
    {
        base_seconds = now.tv_sec;
    }

    return (now.tv_sec - base_seconds) * TICRATE + now.tv_nsec / (1000000000 / TICRATE);
}

void I_Quit(void)
{
    M_SaveDefaults();
    exit(0);
}

void I_Error(char *error, ...)
{
    va_list arguments_list;

    va_start(arguments_list, error);
    fprintf(stderr, "Error: ");
    vfprintf(stderr, error, arguments_list);
    fprintf(stderr, "\n");
    va_end(arguments_list);

    exit(1);
}

// Video

void I_InitGraphics(void) {}
void I_ShutdownGraphics(void) {}
void I_StartFrame(void) {}
void I_StartTic(void) {}
void I_UpdateNoBlit(void) {}

void I_FinishUpdate(void)
{
    frame_count++;
}

void I_ReadScreen(byte *screen)
{
    memcpy(screen, screens[0], SCREENWIDTH * SCREENHEIGHT);
}

void I_SetPalette(byte *palette)
{
    int index;

    for (index = 0; index < 768; index++)
    {
        palette_rgb[index] = gammatable[usegamma][palette[index]];
    }
}

// Network: single player only

void I_InitNetwork(void)
{
    doomcom = calloc(1, sizeof(*doomcom));
    doomcom->ticdup = 1;
    doomcom->id = DOOMCOM_ID;
    doomcom->numplayers = 1;
    doomcom->numnodes = 1;
    netgame = false;
}

void I_NetCmd(void) {}

// Sound: silent (shortcut: no sfx or music, add a mixer feeding host.playSpeaker if wanted)

void I_InitSound(void) {}
void I_UpdateSound(void) {}
void I_SubmitSound(void) {}
void I_ShutdownSound(void) {}
void I_SetChannels(void) {}
void I_SetSfxVolume(int volume) {}
void I_SetMusicVolume(int volume) {}
void I_StopSound(int handle) {}
void I_UpdateSoundParams(int handle, int vol, int sep, int pitch) {}
void I_InitMusic(void) {}
void I_ShutdownMusic(void) {}
void I_PauseSong(int handle) {}
void I_ResumeSong(int handle) {}
void I_PlaySong(int handle, int looping) {}
void I_StopSong(int handle) {}
void I_UnRegisterSong(int handle) {}

int I_GetSfxLumpNum(sfxinfo_t *sfx)
{
    return 0;
}

int I_StartSound(int id, int vol, int sep, int pitch, int priority)
{
    return 0;
}

int I_SoundIsPlaying(int handle)
{
    return 0;
}

int I_RegisterSong(void *data)
{
    return 0;
}
