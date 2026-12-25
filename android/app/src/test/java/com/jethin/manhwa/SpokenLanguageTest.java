package com.jethin.manhwa;

import static org.junit.Assert.*;
import org.junit.Test;

public class SpokenLanguageTest {
    @Test public void recognizesAudioMetadata() {
        for (String code : new String[]{"te", "tel", "te-IN"})
            assertEquals("తెలుగు · Telugu", MoviePlayerActivity.spokenLanguage(code, null));
        for (String code : new String[]{"en", "eng", "en_US"})
            assertEquals("English", MoviePlayerActivity.spokenLanguage(code, null));
        assertEquals("తెలుగు · Telugu", MoviePlayerActivity.spokenLanguage("und", "Telugu 5.1"));
        assertEquals("తెలుగు · Telugu", MoviePlayerActivity.spokenLanguage(null, "తెలుగు"));
        assertEquals("English", MoviePlayerActivity.spokenLanguage(null, "English stereo"));
        assertNull(MoviePlayerActivity.spokenLanguage("hi", "Hindi"));
        assertNull(MoviePlayerActivity.spokenLanguage(null, null));
    }
}
