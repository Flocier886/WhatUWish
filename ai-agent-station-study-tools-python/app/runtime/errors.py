class ToolExecutionError(Exception):
    """Python 工具执行失败时抛出的统一异常。"""

    def __init__(self, error_code: str, error_message: str):
        super().__init__(error_message)
        self.error_code = error_code
        self.error_message = error_message
