package android.print;

import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;

import java.io.File;

/**
 * Writes what the WebView shows to a PDF file without the print screen.
 * It lives in the android.print package because the layout and write callbacks can only be created from there.
 * If a phone doesn't allow this, make() reports failure and the app falls back to the normal print screen,
 * where "Save as PDF" does the same job.
 */
public final class PdfMaker {
    public interface Done { void finished(boolean ok); }

    private PdfMaker() {}

    public static boolean make(PrintDocumentAdapter adapter, PrintAttributes attrs, File out, Done done) {
        try {
            adapter.onStart();
            adapter.onLayout(null, attrs, null, new PrintDocumentAdapter.LayoutResultCallback() {
                @Override
                public void onLayoutFinished(PrintDocumentInfo info, boolean changed) {
                    try {
                        ParcelFileDescriptor fd = ParcelFileDescriptor.open(out,
                                ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE);
                        adapter.onWrite(new PageRange[]{PageRange.ALL_PAGES}, fd, new CancellationSignal(), new PrintDocumentAdapter.WriteResultCallback() {
                            @Override
                            public void onWriteFinished(PageRange[] pages) {
                                close(fd);
                                adapter.onFinish();
                                done.finished(out.length() > 0);
                            }

                            @Override
                            public void onWriteFailed(CharSequence error) {
                                close(fd);
                                adapter.onFinish();
                                done.finished(false);
                            }

                            @Override
                            public void onWriteCancelled() {
                                close(fd);
                                adapter.onFinish();
                                done.finished(false);
                            }
                        });
                    } catch (Throwable t) {
                        done.finished(false);
                    }
                }

                @Override
                public void onLayoutFailed(CharSequence error) { done.finished(false); }

                @Override
                public void onLayoutCancelled() { done.finished(false); }
            }, null);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    private static void close(ParcelFileDescriptor fd) {
        try { fd.close(); } catch (Exception ignored) {}
    }
}
