package com.flocier.domain.agent.artifact.content;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;

/** 只允许读取固定字节数的流视图；用于 Range 响应，避免把整个对象交给传输层。 */
public final class ArtifactBoundedInputStream extends FilterInputStream {
    private long remaining;

    public ArtifactBoundedInputStream(InputStream input, long limit) {
        super(input);
        this.remaining = Math.max(0L, limit);
    }

    @Override
    public int read() throws IOException {
        if (remaining <= 0) {
            return -1;
        }
        int value = super.read();
        if (value >= 0) {
            remaining--;
        }
        return value;
    }

    @Override
    public int read(byte[] buffer, int offset, int length) throws IOException {
        if (remaining <= 0) {
            return -1;
        }
        int read = super.read(buffer, offset, (int) Math.min(length, remaining));
        if (read > 0) {
            remaining -= read;
        }
        return read;
    }

    @Override
    public long skip(long count) throws IOException {
        long skipped = super.skip(Math.min(count, remaining));
        remaining -= skipped;
        return skipped;
    }

    @Override
    public int available() throws IOException {
        return (int) Math.min(super.available(), remaining);
    }
}
